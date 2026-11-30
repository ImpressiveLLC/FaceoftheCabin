package com.cabin.orchestrator.devices;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * W-181: its own table, because device config attributes are copied into the open device read and a declaration keeps
 * who made it.
 */
@Repository
public class JdbcCheckinDeclarationStore implements CheckinDeclarations {

    private final JdbcTemplate jdbc;

    public JdbcCheckinDeclarationStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        jdbc.execute("""
            CREATE TABLE IF NOT EXISTS device_checkin_declaration (
              device_id TEXT PRIMARY KEY,
              minutes   INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 10080),
              set_by    TEXT NOT NULL,
              set_at    TIMESTAMPTZ NOT NULL
            )""");
    }

    @Override
    public Map<String, Declaration> all() {
        Map<String, Declaration> out = new LinkedHashMap<>();
        jdbc.query("SELECT device_id, minutes, set_by, set_at FROM device_checkin_declaration", rs -> {
            Declaration d = new Declaration(rs.getString("device_id"), rs.getInt("minutes"), rs.getString("set_by"),
                rs.getTimestamp("set_at").toInstant());
            out.put(d.deviceId(), d);
        });
        return out;
    }

    @Override
    public void put(Declaration d) {
        jdbc.update("""
            INSERT INTO device_checkin_declaration (device_id, minutes, set_by, set_at) VALUES (?,?,?,?)
            ON CONFLICT (device_id) DO UPDATE SET
              minutes = EXCLUDED.minutes, set_by = EXCLUDED.set_by, set_at = EXCLUDED.set_at""",
            d.deviceId(), d.minutes(), d.setBy(), Timestamp.from(d.setAt()));
    }

    @Override
    public void remove(String deviceId) {
        jdbc.update("DELETE FROM device_checkin_declaration WHERE device_id = ?", deviceId);
    }
}
