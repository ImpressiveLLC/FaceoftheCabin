"""Stateful stand-in for docker, for scripts/test_deploy_discovery.sh: images, tags, one cabin-discovery container.

Nothing real is touched. Each call records the time bound it was given (TIMEOUT_LIMIT, set by the test's `timeout`
shim), so a call made without the wrapper shows up as unbounded.

While it runs, each call holds an OS lock on <state>.live.<pid>. The operating system drops the lock when the
process dies, however it dies, so a file left behind by a killed call is never mistaken for a running one.
`fake_docker_discovery.py --settle <state>` waits until no call is running and exits 1 if one still is after 60 s.
"""
import glob
import json
import os
import sys
import time


def lock(handle):
    """Take an exclusive lock without waiting; raises OSError when another process holds it."""
    if os.name == "nt":
        import msvcrt
        handle.seek(0)
        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
    else:
        import fcntl
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)


def settle(state):
    end = time.time() + 60
    while time.time() < end:
        running = False
        for path in glob.glob(glob.escape(state) + ".live.*"):
            try:
                with open(path, "a") as handle:
                    lock(handle)
                os.remove(path)
            except OSError:
                running = True
        if not running:
            return 0
        time.sleep(0.05)
    return 1


if sys.argv[1] == "--settle":
    sys.exit(settle(sys.argv[2]))

P = os.environ["STATE"]
a = sys.argv[1:]
LIVE = open(P + ".live." + str(os.getpid()), "w")
lock(LIVE)
with open(P) as f:
    S = json.load(f)
F, tags, C = S["faults"], S["tags"], S["container"]
S["log"].append({"args": a, "tag": os.environ.get("IMAGE_TAG", ""), "limit": os.environ.get("TIMEOUT_LIMIT")})


def save():
    with open(P, "w") as f:
        json.dump(S, f)


def done(code=0, out=None, err=None):
    if out is not None:
        print(out)
    if err:
        print(err, file=sys.stderr)
    save()
    sys.exit(code)


def phase(name):
    """Tell the test which phase has been reached."""
    with open(P + ".phase", "w") as f:
        f.write(name)


def hold():
    """Block until the test releases this call (bounded), never for a guessed number of seconds."""
    save()
    end = time.time() + 60
    while not os.path.exists(P + ".release") and time.time() < end:
        time.sleep(0.05)
    sys.exit(1)


def build_contexts(path):
    """{service: build context} of one compose file, for the block form the helper and the test write."""
    found, service, building = {}, None, False
    with open(path) as f:
        for line in f:
            text, indent = line.strip(), len(line) - len(line.lstrip(" "))
            if indent == 2 and text.endswith(":"):
                service, building = text[:-1], False
            elif indent == 4:
                building = text == "build:"
            elif indent == 6 and building and text.startswith("context:"):
                found[service] = text[len("context:"):].strip().strip('"')
    return found


def resolve(ref):
    if ref in tags:
        return tags[ref]
    if ref in tags.values() and not F.get("containerd") and ref not in F.get("gone", []):
        return ref
    return None


if a[0] == "inspect":
    fmt = a[a.index("--format") + 1]
    if C is None:
        done(1, err="Error: No such object: cabin-discovery")
    if fmt == "{{.Id}}":
        done(0, C.get("cid", "c1"))
    if "State.Status" in fmt:
        if C["health"] == "starting":
            phase("waiting")
        done(0, C["status"] + " " + C["health"])
    if "ImageManifestDescriptor" in fmt:
        done(0, C["image"] + " linux/amd64")
    if "Config.Image" in fmt:
        done(0, C["ref"])
    done(0, "sha256:cfg-" + C["image"][7:] if F.get("containerd") else C["image"])

if a[:2] == ["image", "inspect"]:
    if F.get("daemon"):
        done(1, err="Cannot connect to the Docker daemon")
    ref = a[-1]
    got = resolve(ref)
    if got is None or got in F.get("gone", []):
        done(1, err="Error response from daemon: No such image: " + ref)
    done(0, "sha256:idx-" + got[7:] if F.get("containerd") and "--platform" not in a else got)

if a[0] == "tag":
    latest = a[2].endswith(":latest")
    if latest and F.get("hold_promote"):
        phase("promoting")
        hold()  # interrupted before the tag moved
    if latest and F.get("tag_latest"):
        done(1, err="tag failed")
    if latest and F.get("swap_at_promote"):
        tags[a[1]] = "sha256:sub"
    if F.get("tag"):
        done(1, err="tag failed")
    got = resolve(a[1])
    if got is None:
        done(1, err="Error response from daemon: No such image: " + a[1])
    tags[a[2]] = got
    done()

if a[0] == "compose":
    verb = next(x for x in a if x in ("build", "up"))
    ref = "cabin-discovery:" + (os.environ.get("IMAGE_TAG") or "latest")
    if verb == "build":
        # Read the files now, while the override still exists. A later file wins, as in compose.
        files = [a[i + 1] for i, x in enumerate(a) if x == "-f"]
        missing = [f for f in files if not os.path.exists(f)]
        if missing:
            done(1, err="no such compose file: " + missing[0])
        parsed = [build_contexts(f) for f in files]
        context = None
        for contexts in parsed:
            context = contexts.get("cabin-discovery", context)
        if context and not os.path.isabs(context):
            context = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(files[0])), context))
        S["log"][-1].update(context=context, services=a[a.index("build") + 1:],
                            overrides=sorted(s for c in parsed[2:] for s in c))
        if F.get("build"):
            done(1, err="build failed")
        tags[ref] = "sha256:new"
        done()
    lkg = ref.endswith(":lkg")
    fault = F.get("recovery" if lkg else "release")  # times-out wedged up-fails unhealthy starting exits wrong-id
    if fault == "times-out":
        done(124)  # what the timeout wrapper returns when the bound is reached
    if fault == "wedged":
        hold()  # only the test watchdog ends this
    if fault == "up-fails":
        done(1, err="up failed")
    if F.get("swap_at_up") == ("recovery" if lkg else "release"):
        tags[ref] = "sha256:sub"
    if not lkg and F.get("lkg_moves_at_release"):
        tags["cabin-discovery:lkg"] = "sha256:sub"
    got = resolve(ref)
    if got is None:
        done(1, err="no image for " + ref)
    S["container"] = {"image": "sha256:other" if fault == "wrong-id" else got, "ref": ref, "cid": "c2",
                      "status": "exited" if fault == "exits" else "running",
                      "health": fault if fault in ("unhealthy", "starting") else "healthy"}
    done()

done(1, err="the fake does not know this call: " + " ".join(a))
