package com.clinic.mapper;

import org.apache.ibatis.annotations.*;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

public interface ReminderMapper {
    record Candidate(long id, long slotId) {}

    @Select("""
            SELECT a.id, a.slot_id FROM clinic_slot s JOIN appointment a ON a.slot_id=s.id
            WHERE s.service_date BETWEEN DATE(#{now}) AND DATE(#{through})
              AND TIMESTAMP(s.service_date,IF(s.period='AM',#{am},#{pm})) > #{now}
              AND TIMESTAMP(s.service_date,IF(s.period='AM',#{am},#{pm})) <= #{through}
              AND s.status='OPEN' AND s.closed_at IS NULL AND a.status='BOOKED' AND a.id>#{after}
              AND NOT EXISTS (SELECT 1 FROM notification_event e WHERE e.event='VISIT_REMINDER'
                  AND e.appointment_id=a.id AND e.recipient_id=a.owner_user_id)
            ORDER BY a.id LIMIT #{size}
            """)
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class),
            @Arg(column = "slot_id", javaType = long.class)
    })
    List<Candidate> candidates(@Param("now") LocalDateTime now, @Param("through") LocalDateTime through,
                               @Param("am") LocalTime am, @Param("pm") LocalTime pm,
                               @Param("after") long after, @Param("size") int size);

    @Insert("""
            INSERT INTO notification_event(event, slot_id, appointment_id, recipient_id, content, created_at, next_retry_at)
            SELECT 'VISIT_REMINDER', a.slot_id, a.id, a.owner_user_id, #{content}, #{now}, #{now}
            FROM appointment a WHERE a.id=#{row.id} AND a.slot_id=#{row.slotId} AND a.status='BOOKED'
            ON DUPLICATE KEY UPDATE id=notification_event.id
            """)
    void enqueue(@Param("row") Candidate row, @Param("content") String content, @Param("now") LocalDateTime now);

    @Select("""
            SELECT EXISTS(SELECT 1 FROM notification_event e JOIN appointment a ON a.id=e.appointment_id
              WHERE e.id=#{id} AND e.event='VISIT_REMINDER' AND a.status='BOOKED'
                AND a.slot_id=e.slot_id AND a.owner_user_id=e.recipient_id)
            """)
    boolean booked(long id);

    record Entry(long id, long appointmentId, String status, int attempts, String lastError,
                 LocalDateTime nextRetryAt, LocalDateTime sentAt) {}

    @Select("""
            SELECT e.id, e.appointment_id, e.status, e.attempts, e.last_error, e.next_retry_at, n.sent_at
            FROM notification_event e LEFT JOIN notification n ON n.event_id=e.id
            WHERE e.slot_id=#{slot} AND e.event='VISIT_REMINDER' ORDER BY e.id
            """)
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class),
            @Arg(column = "appointment_id", javaType = long.class),
            @Arg(column = "status", javaType = String.class),
            @Arg(column = "attempts", javaType = int.class),
            @Arg(column = "last_error", javaType = String.class),
            @Arg(column = "next_retry_at", javaType = LocalDateTime.class),
            @Arg(column = "sent_at", javaType = LocalDateTime.class)
    })
    List<Entry> list(long slot);

    @Select("""
            SELECT id FROM notification_event WHERE slot_id=#{slot} AND event='VISIT_REMINDER'
              AND status='FAILED' AND (#{id} IS NULL OR id=#{id}) ORDER BY id FOR UPDATE
            """)
    List<Long> failures(@Param("slot") long slot, @Param("id") Long id);

    @Update("""
            UPDATE notification_event SET status='PENDING', next_retry_at=#{now}
            WHERE id=#{id} AND event='VISIT_REMINDER' AND status='FAILED'
            """)
    int retry(@Param("id") long id, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE notification_event SET status='SKIPPED', next_retry_at=NULL, last_error=#{reason}
            WHERE id=#{id} AND event='VISIT_REMINDER' AND status IN ('PENDING','FAILED')
            """)
    void skip(@Param("id") long id, @Param("reason") String reason);
}
