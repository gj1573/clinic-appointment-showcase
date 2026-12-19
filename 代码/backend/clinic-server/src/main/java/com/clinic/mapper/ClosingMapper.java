package com.clinic.mapper;

import com.clinic.model.SlotPeriod;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

public interface ClosingMapper {
    @Insert("""
            INSERT INTO attendance_policy (id, first_start) VALUES (1, #{start})
            ON DUPLICATE KEY UPDATE first_start=first_start
            """)
    void enable(LocalDateTime start);

    @Select("SELECT first_start FROM attendance_policy WHERE id=1")
    LocalDateTime firstStart();

    @Select("""
            SELECT id FROM clinic_slot
            WHERE status='OPEN' AND closed_at IS NULL AND period=#{period} AND service_date<=#{through} AND id>#{after}
            ORDER BY id LIMIT #{limit}
            """)
    List<Long> candidates(@Param("period") SlotPeriod period, @Param("through") LocalDate through,
                          @Param("after") long after, @Param("limit") int limit);

    @Select("""
            SELECT service_date FROM clinic_slot
            WHERE id=#{slot} AND period=#{period} AND status='OPEN' AND closed_at IS NULL FOR UPDATE
            """)
    LocalDate lockUnclosed(@Param("slot") long slot, @Param("period") SlotPeriod period);

    // 同一排班下所有写操作已由父行锁串行化。没有完整签到依据时只处理已到院者。
    @Update("""
            UPDATE appointment SET attendance = CASE
              WHEN EXISTS (SELECT 1 FROM visit_queue q WHERE q.appointment_id=appointment.id)
              THEN 'REVIEW_REQUIRED' ELSE 'NO_SHOW' END
            WHERE slot_id=#{slot} AND status='BOOKED' AND attendance IS NULL
              AND ((#{full} AND NOT EXISTS (SELECT 1 FROM visit_queue q WHERE q.appointment_id=appointment.id))
                OR EXISTS (SELECT 1 FROM visit_queue q WHERE q.appointment_id=appointment.id
                           AND q.status IN ('WAITING','CALLED','MISSED')))
            ORDER BY id
            """)
    int mark(@Param("slot") long slot, @Param("full") boolean full);

    @Update("UPDATE clinic_slot SET closed_at=#{now} WHERE id=#{slot} AND closed_at IS NULL")
    int close(@Param("slot") long slot, @Param("now") LocalDateTime now);
}
