"""Run inside the disposable HA container using its own websocket client."""
import asyncio
import json
import sys

import aiohttp


async def main():
    token, commands = json.load(sys.stdin)
    async with aiohttp.ClientSession() as client:
        async with client.ws_connect("http://127.0.0.1:8123/api/websocket") as ws:
            if (await ws.receive_json())["type"] != "auth_required":
                raise RuntimeError("Unexpected HA greeting")
            await ws.send_json({"type": "auth", "access_token": token})
            if (await ws.receive_json())["type"] != "auth_ok":
                raise RuntimeError("Simulator login failed")
            results = []
            for i, command in enumerate(commands, 1):
                await ws.send_json({"id": i, **command})
                response = await ws.receive_json()
                if response.get("id") != i or not response.get("success"):
                    raise RuntimeError(f"{command['type']} failed: {response.get('error')}")
                results.append(response["result"])
            print(json.dumps(results))


if __name__ == "__main__":
    asyncio.run(main())
