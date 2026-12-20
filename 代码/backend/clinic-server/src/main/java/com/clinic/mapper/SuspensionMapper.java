package com.clinic.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;

public interface SuspensionMapper {
    record Audit(Long admin, String reason, LocalDateTime time, int booked, int unconfirmed, int cancelled) {}

    @Select("""
            SELECT s.suspended_by, s.suspend_reason, s.suspended_at,
              (SELECT COUNT(*) FROM appointment WHERE slot_id=s.id AND status='BOOKED'),
              (SELECT COUNT(*) FROM appointment WHERE slot_id=s.id AND status='PENDING' AND expires_at > #{now}),
              (SELECT COUNT(*) FROM appointment WHERE slot_id=s.id AND status='CANCELLED' AND cancelled_by='ADMIN')
            FROM clinic_slot s WHERE s.id=#{slot}
            """)
    Audit audit(@Param("slot") long slot, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE appointment SET status='EXPIRED'
            WHERE slot_id=#{slot} AND status='PENDING' AND expires_at <= #{now} ORDER BY id
            """)
    int expire(@Param("slot") long slot, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE clinic_slot SET status='SUSPENDED', suspended_by=#{admin},
                suspend_reason=#{reason}, suspended_at=#{now}
            WHERE id=#{slot} AND status='OPEN' AND closed_at IS NULL
            """)
    int suspend(@Param("slot") long slot, @Param("admin") long admin,
                @Param("reason") String reason, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE appointment SET status='CANCELLED', cancelled_by='ADMIN',
                cancel_reason=#{reason}, cancelled_at=#{now}
            WHERE slot_id=#{slot} AND attendance IS NULL
              AND (status='BOOKED' OR (status='PENDING' AND expires_at > #{now}))
              AND NOT EXISTS (SELECT 1 FROM visit_queue q WHERE q.appointment_id=appointment.id)
            ORDER BY id
            """)
    int cancel(@Param("slot") long slot, @Param("reason") String reason, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE clinic_slot SET remaining=remaining+#{count}
            WHERE id=#{slot} AND status='SUSPENDED' AND remaining+#{count}<=capacity
            """)
    int restore(@Param("slot") long slot, @Param("count") int count);

    @Insert("""
            INSERT INTO notification_event
                (event, slot_id, appointment_id, recipient_id, content, created_at, next_retry_at)
            SELECT 'SLOT_SUSPENDED', a.slot_id, a.id, a.owner_user_id,
                CONCAT(s.service_date, IF(s.period='AM',' 上午',' 下午'), ' · ', d.name,
                       ' 已停诊，预约已取消。原因：', a.cancel_reason), a.cancelled_at, a.cancelled_at
            FROM appointment a JOIN clinic_slot s ON s.id=a.slot_id JOIN staff d ON d.id=s.doctor_id
            WHERE a.slot_id=#{slot} AND a.status='CANCELLED' AND a.cancelled_by='ADMIN'
            ORDER BY a.id
            """)
    int enqueue(long slot);
}
