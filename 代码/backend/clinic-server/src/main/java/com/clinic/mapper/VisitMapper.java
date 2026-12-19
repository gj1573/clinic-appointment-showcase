package com.clinic.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;

public interface VisitMapper {
    // 调用者已锁定排班。已完成的记录也参与两种序号的计算。
    @Insert("""
            INSERT INTO visit_queue (slot_id, appointment_id, queue_no, sort_seq, status, checked_in_at)
            SELECT #{slot}, #{id}, COALESCE(MAX(queue_no), 0)+1, COALESCE(MAX(sort_seq), 0)+1, 'WAITING', #{now}
            FROM visit_queue WHERE slot_id = #{slot}
            """)
    void checkIn(@Param("slot") long slot, @Param("id") long id, @Param("now") LocalDateTime now);

    @Select("SELECT appointment_id FROM visit_queue WHERE current_slot = #{slot}")
    Long current(long slot);

    @Select("""
            SELECT appointment_id FROM visit_queue
            WHERE slot_id = #{slot} AND status = 'WAITING' ORDER BY sort_seq, id LIMIT 1
            """)
    Long head(long slot);

    @Select("""
            SELECT appointment_id FROM call_request
            WHERE doctor_id = #{doctor} AND request_id = #{key} AND action = 'CALL_NEXT'
            """)
    Long called(@Param("doctor") long doctor, @Param("key") String key);

    @Insert("""
            INSERT INTO call_request (doctor_id, request_id, action, slot_id, appointment_id, created_at)
            VALUES (#{doctor}, #{key}, 'CALL_NEXT', #{slot}, #{id}, #{now})
            """)
    void record(@Param("doctor") long doctor, @Param("key") String key, @Param("slot") long slot,
                @Param("id") long id, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE visit_queue SET status = 'CALLED', called_at = #{now}
            WHERE appointment_id = #{id} AND status = 'WAITING'
            """)
    int call(@Param("id") long id, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE visit_queue SET status = 'IN_SERVICE', started_at = #{now}
            WHERE appointment_id = #{id} AND status = 'CALLED'
            """)
    int start(@Param("id") long id, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE visit_queue SET status = 'COMPLETED', completed_at = #{now}
            WHERE appointment_id = #{id} AND status = 'IN_SERVICE'
            """)
    int complete(@Param("id") long id, @Param("now") LocalDateTime now);
}
