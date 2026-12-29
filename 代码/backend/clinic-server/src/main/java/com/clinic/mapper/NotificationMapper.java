package com.clinic.mapper;

import org.apache.ibatis.annotations.*;

import java.time.LocalDateTime;
import java.util.List;

public interface NotificationMapper {
    record Counts(int sent, int pending, int failed, String failureReason) {}

    @Select("""
            SELECT COUNT(IF(status='SENT',1,NULL)), COUNT(IF(status='PENDING',1,NULL)),
                   COUNT(IF(status='FAILED',1,NULL)), MAX(IF(status='FAILED',last_error,NULL))
            FROM notification_event WHERE slot_id=#{slot} AND event='SLOT_SUSPENDED'
            """)
    Counts counts(long slot);

    @Update("""
            UPDATE notification_event SET status='PENDING', next_retry_at=#{now}
            WHERE slot_id=#{slot} AND event='SLOT_SUSPENDED' AND status='FAILED'
            """)
    int retry(@Param("slot") long slot, @Param("now") LocalDateTime now);

    record Message(long id, String event, long appointmentId, String content, LocalDateTime sentAt) {}

    @Select("""
            SELECT e.id, e.event, e.appointment_id, e.content, n.sent_at
            FROM notification_event e JOIN notification n ON n.event_id=e.id
            WHERE e.recipient_id=#{owner} AND e.status='SENT'
            ORDER BY n.sent_at DESC, e.id DESC
            """)
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class),
            @Arg(column = "event", javaType = String.class),
            @Arg(column = "appointment_id", javaType = long.class),
            @Arg(column = "content", javaType = String.class),
            @Arg(column = "sent_at", javaType = LocalDateTime.class)
    })
    List<Message> inbox(long owner);

    record Job(long id, int attempts, long slotId, String event) {}

    @Select("""
            SELECT id, attempts, slot_id, event FROM notification_event
            WHERE status IN ('PENDING','FAILED') AND next_retry_at<=#{now}
            ORDER BY next_retry_at, id LIMIT 50
            """)
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class),
            @Arg(column = "attempts", javaType = int.class),
            @Arg(column = "slot_id", javaType = long.class),
            @Arg(column = "event", javaType = String.class)
    })
    List<Job> due(LocalDateTime now);

    @Select("""
            SELECT id FROM notification_event WHERE id=#{id} AND status IN ('PENDING','FAILED')
              AND attempts=#{attempts} AND next_retry_at<=#{now} FOR UPDATE SKIP LOCKED
            """)
    Long claim(@Param("id") long id, @Param("attempts") int attempts, @Param("now") LocalDateTime now);

    record Offer(String appointmentStatus, LocalDateTime expiresAt, String waitlistStatus, boolean matches) {}

    @Select("""
            SELECT a.status AS appointment_status, a.expires_at, w.status AS waitlist_status,
                   COALESCE(a.slot_id=e.slot_id AND w.slot_id=e.slot_id
                     AND w.patient_id=a.patient_id AND w.owner_user_id=a.owner_user_id
                     AND p.owner_user_id=a.owner_user_id AND e.recipient_id=a.owner_user_id, FALSE) AS matches
            FROM notification_event e JOIN appointment a ON a.id=e.appointment_id
            LEFT JOIN waitlist_entry w ON w.appointment_id=a.id
            LEFT JOIN patient_profile p ON p.id=a.patient_id
            WHERE e.id=#{id} AND e.slot_id=#{slotId} AND e.event='WAITLIST_OFFER'
            """)
    @ConstructorArgs({
            @Arg(column = "appointment_status", javaType = String.class),
            @Arg(column = "expires_at", javaType = LocalDateTime.class),
            @Arg(column = "waitlist_status", javaType = String.class),
            @Arg(column = "matches", javaType = boolean.class)
    })
    Offer offer(@Param("id") long id, @Param("slotId") long slotId);

    @Update("""
            UPDATE notification_event SET status='SKIPPED', last_error=#{reason}, next_retry_at=NULL
            WHERE id=#{id} AND event='WAITLIST_OFFER' AND status IN ('PENDING','FAILED')
            """)
    int skipOffer(@Param("id") long id, @Param("reason") String reason);

    @Select("SELECT EXISTS(SELECT 1 FROM notification WHERE event_id=#{id})")
    boolean delivered(long id);

    @Insert("INSERT INTO notification(event_id,sent_at) VALUES(#{id},#{now})")
    int deliver(@Param("id") long id, @Param("now") LocalDateTime now);

    @Update("UPDATE notification_event SET status='SENT', attempts=attempts+1, last_error=NULL, next_retry_at=NULL WHERE id=#{id}")
    int sent(long id);

    @Update("""
            UPDATE notification_event SET status='FAILED', attempts=attempts+1,
                last_error=#{error}, next_retry_at=#{retry}
            WHERE id=#{id} AND status IN ('PENDING','FAILED') AND attempts=#{attempts}
            """)
    int failed(@Param("id") long id, @Param("attempts") int attempts,
               @Param("error") String error, @Param("retry") LocalDateTime retry);
}
