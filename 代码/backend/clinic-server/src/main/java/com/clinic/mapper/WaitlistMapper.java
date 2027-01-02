package com.clinic.mapper;

import com.clinic.model.SlotPeriod;
import org.apache.ibatis.annotations.*;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

public interface WaitlistMapper {
    record Entry(long id, long slotId, long patientId, String patientName, String doctorName,
                 LocalDate date, SlotPeriod period, String status, LocalDateTime joinedAt,
                 Long appointmentId, LocalDateTime expiresAt) {}

    String OWNED = """
            SELECT w.id,w.slot_id,w.patient_id,p.display_name,d.name,s.service_date,s.period,
                   w.status,w.joined_at,w.appointment_id,a.expires_at
            FROM waitlist_entry w JOIN patient_profile p ON p.id=w.patient_id
            JOIN clinic_slot s ON s.id=w.slot_id JOIN staff d ON d.id=s.doctor_id
            LEFT JOIN appointment a ON a.id=w.appointment_id
            WHERE w.owner_user_id=#{owner}
            """;

    @Select(OWNED + " ORDER BY w.joined_at DESC,w.id DESC")
    @Results(id = "entry")
    @ConstructorArgs({
            @Arg(column="id", javaType=long.class), @Arg(column="slot_id", javaType=long.class),
            @Arg(column="patient_id", javaType=long.class), @Arg(column="display_name", javaType=String.class),
            @Arg(column="name", javaType=String.class), @Arg(column="service_date", javaType=LocalDate.class),
            @Arg(column="period", javaType=SlotPeriod.class), @Arg(column="status", javaType=String.class),
            @Arg(column="joined_at", javaType=LocalDateTime.class), @Arg(column="appointment_id", javaType=Long.class),
            @Arg(column="expires_at", javaType=LocalDateTime.class)
    })
    List<Entry> list(long owner);

    @Select(OWNED + " AND w.request_id=#{key}")
    @ResultMap("entry")
    Entry byRequest(@Param("owner") long owner, @Param("key") String key);

    @Select(OWNED + " AND w.id=#{id}")
    @ResultMap("entry")
    Entry owned(@Param("owner") long owner, @Param("id") long id);

    @Select("SELECT EXISTS(SELECT 1 FROM appointment WHERE slot_id=#{slot} AND active_patient_id=#{patient})")
    boolean occupied(@Param("slot") long slot, @Param("patient") long patient);

    @Insert("""
            INSERT INTO waitlist_entry(slot_id,owner_user_id,patient_id,request_id,joined_at)
            VALUES(#{slot},#{owner},#{patient},#{key},#{now})
            """)
    void join(@Param("slot") long slot, @Param("owner") long owner, @Param("patient") long patient,
              @Param("key") String key, @Param("now") LocalDateTime now);

    @Update("UPDATE waitlist_entry SET status='CANCELLED' WHERE id=#{id} AND status='WAITING'")
    int cancel(long id);

    record Candidate(long id, long owner, long patient) {}

    @Select("""
            SELECT id,owner_user_id,patient_id FROM waitlist_entry
            WHERE slot_id=#{slot} AND status='WAITING' ORDER BY joined_at,id LIMIT 1
            """)
    @ConstructorArgs({
            @Arg(column="id", javaType=long.class), @Arg(column="owner_user_id", javaType=long.class),
            @Arg(column="patient_id", javaType=long.class)
    })
    Candidate first(long slot);

    @Update("""
            UPDATE waitlist_entry SET status='OFFERED',appointment_id=#{appointment}
            WHERE id=#{id} AND status='WAITING'
            """)
    int offer(@Param("id") long id, @Param("appointment") long appointment);

    @Insert("""
            INSERT INTO notification_event(event,slot_id,appointment_id,recipient_id,content,created_at,next_retry_at)
            VALUES ('WAITLIST_OFFER',#{slot},#{appointment},#{owner},#{content},#{now},#{now})
            """)
    int notifyOffer(@Param("slot") long slot, @Param("appointment") long appointment,
                    @Param("owner") long owner, @Param("content") String content, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE waitlist_entry SET status=#{status}
            WHERE appointment_id=#{appointment} AND status IN ('OFFERED','CONFIRMED')
            """)
    int transition(@Param("appointment") long appointment, @Param("status") String status);

    // 来源必须与原候补及已确认状态相符。普通挂号或前次改签生成的新单不得关联候补。
    @Select("""
            SELECT CASE WHEN a.request_id LIKE 'waitlist-%' THEN
                     IF(w.status='CONFIRMED' AND w.slot_id=a.slot_id AND w.patient_id=a.patient_id
                        AND w.owner_user_id=a.owner_user_id AND a.request_id=CONCAT('waitlist-',w.id),1,-1)
                   ELSE IF(w.id IS NULL,0,-1) END
            FROM appointment a LEFT JOIN waitlist_entry w ON w.appointment_id=a.id
            WHERE a.id=#{id}
            """)
    int expectedTransition(long id);

    @Update("""
            UPDATE waitlist_entry w LEFT JOIN appointment a ON a.id=w.appointment_id
            SET w.status=IF(a.status='EXPIRED','EXPIRED','CANCELLED')
            WHERE w.slot_id=#{slot} AND w.status IN ('WAITING','OFFERED','CONFIRMED')
            """)
    void suspend(long slot);

    record Counts(int waiting, int offered) {}

    @Select("""
            SELECT COUNT(IF(status='WAITING',1,NULL)),COUNT(IF(status='OFFERED',1,NULL))
            FROM waitlist_entry WHERE slot_id=#{slot}
            """)
    Counts counts(long slot);

    @Select("""
            SELECT DISTINCT w.slot_id FROM waitlist_entry w JOIN clinic_slot s ON s.id=w.slot_id
            WHERE w.status='WAITING' AND w.slot_id>#{after}
              AND TIMESTAMP(s.service_date,IF(s.period='AM',#{am},#{pm}))<=#{now}
            ORDER BY w.slot_id LIMIT #{size}
            """)
    List<Long> started(@Param("after") long after, @Param("now") LocalDateTime now,
                       @Param("am") LocalTime am, @Param("pm") LocalTime pm, @Param("size") int size);

    @Update("UPDATE waitlist_entry SET status='EXPIRED' WHERE slot_id=#{slot} AND status='WAITING'")
    void expireWaiting(long slot);
}
