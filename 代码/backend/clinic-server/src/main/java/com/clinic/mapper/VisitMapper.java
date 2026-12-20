package com.clinic.mapper;

import org.apache.ibatis.annotations.Arg;
import org.apache.ibatis.annotations.ConstructorArgs;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.ResultMap;
import org.apache.ibatis.annotations.Results;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;

public interface VisitMapper {
    @Update("UPDATE clinic_slot SET queue_version = queue_version + 1 WHERE id = #{slot}")
    void advanceVersion(long slot);

    @Select("SELECT queue_version FROM clinic_slot WHERE id = #{slot}")
    long version(long slot);

    record Waiting(long appointmentId, long sortSeq) {}

    @Select("SELECT appointment_id, sort_seq FROM visit_queue WHERE slot_id=#{slot} AND status='WAITING'")
    @ConstructorArgs({
            @Arg(column = "appointment_id", javaType = long.class),
            @Arg(column = "sort_seq", javaType = long.class)
    })
    java.util.List<Waiting> waiting(long slot);

    record Audience(long owner, long doctor) {}

    @Select("""
            SELECT a.owner_user_id, s.doctor_id FROM appointment a JOIN clinic_slot s ON a.slot_id=s.id
            WHERE a.id=#{id}
            """)
    Audience audience(long id);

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

    record Operation(String action, long slotId, long appointmentId, int roundNo) {}

    String OPERATION = "SELECT action, slot_id, appointment_id, round_no FROM call_request ";

    @Select(OPERATION + "WHERE doctor_id = #{doctor} AND request_id = #{key}")
    @Results(id = "operation")
    @ConstructorArgs({
            @Arg(column = "action", javaType = String.class),
            @Arg(column = "slot_id", javaType = long.class),
            @Arg(column = "appointment_id", javaType = long.class),
            @Arg(column = "round_no", javaType = int.class)
    })
    Operation doctorRequest(@Param("doctor") long doctor, @Param("key") String key);

    @Select(OPERATION + "WHERE user_id = #{user} AND request_id = #{key}")
    @ResultMap("operation")
    Operation userRequest(@Param("user") long user, @Param("key") String key);

    @Insert("""
            INSERT INTO call_request (doctor_id, user_id, request_id, action, slot_id, appointment_id, round_no, created_at)
            VALUES (#{doctor}, #{user}, #{key}, #{op.action}, #{op.slotId}, #{op.appointmentId}, #{op.roundNo}, #{now})
            """)
    void record(@Param("doctor") Long doctor, @Param("user") Long user, @Param("key") String key,
                @Param("op") Operation operation, @Param("now") LocalDateTime now);

    @Select("SELECT MAX(sort_seq) + 1 FROM visit_queue WHERE slot_id = #{slot}")
    long nextSequence(long slot);

    @Update("""
            UPDATE visit_queue SET status = 'MISSED'
            WHERE appointment_id = #{id} AND status = 'CALLED' AND round_no = #{round}
            """)
    int miss(@Param("id") long id, @Param("round") int round);

    @Update("""
            UPDATE visit_queue SET status = 'WAITING', sort_seq = #{seq}, round_no = round_no + 1, called_at = NULL
            WHERE appointment_id = #{id} AND status = 'MISSED' AND round_no = #{round}
            """)
    int requeue(@Param("id") long id, @Param("round") int round, @Param("seq") long sequence);

    @Update("""
            UPDATE visit_queue SET status = 'CALLED', called_at = #{now}
            WHERE appointment_id = #{id} AND status = 'WAITING'
            """)
    int call(@Param("id") long id, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE visit_queue SET status = 'IN_SERVICE', started_at = #{now}
            WHERE appointment_id = #{id} AND status = 'CALLED' AND round_no = #{round}
            """)
    int start(@Param("id") long id, @Param("round") int round, @Param("now") LocalDateTime now);

    @Update("""
            UPDATE visit_queue SET status = 'COMPLETED', completed_at = #{now}
            WHERE appointment_id = #{id} AND status = 'IN_SERVICE'
            """)
    int complete(@Param("id") long id, @Param("now") LocalDateTime now);
}
