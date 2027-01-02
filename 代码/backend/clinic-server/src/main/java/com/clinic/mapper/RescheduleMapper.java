package com.clinic.mapper;

import com.clinic.model.RescheduleResult.Decision;
import com.clinic.model.RescheduleResult.Link;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Arg;
import org.apache.ibatis.annotations.ConstructorArgs;
import java.time.LocalDateTime;
import java.time.LocalDate;
import com.clinic.model.SlotPeriod;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

public interface RescheduleMapper {
    @Select("""
            SELECT owner_user_id, request_id, source_appointment_id, target_slot_id, outcome,
                   new_appointment_id, failure_code, failure_http, failure_message, decided_at
            FROM appointment_reschedule WHERE owner_user_id=#{owner} AND request_id=#{key}
            """)
    @ConstructorArgs({
            @Arg(column="owner_user_id", javaType=long.class),
            @Arg(column="request_id", javaType=String.class),
            @Arg(column="source_appointment_id", javaType=long.class),
            @Arg(column="target_slot_id", javaType=long.class),
            @Arg(column="outcome", javaType=String.class),
            @Arg(column="new_appointment_id", javaType=Long.class),
            @Arg(column="failure_code", javaType=String.class),
            @Arg(column="failure_http", javaType=Integer.class),
            @Arg(column="failure_message", javaType=String.class),
            @Arg(column="decided_at", javaType=LocalDateTime.class)
    })
    Decision find(@Param("owner") long owner, @Param("key") String key);

    @Insert("""
            INSERT INTO appointment_reschedule
              (owner_user_id, request_id, source_appointment_id, target_slot_id, outcome, new_appointment_id,
               failure_code, failure_http, failure_message, decided_at)
            VALUES (#{ownerUserId},#{requestId},#{sourceAppointmentId},#{targetSlotId},#{outcome},
                    #{newAppointmentId},#{failureCode},#{failureHttp},#{failureMessage},#{decidedAt})
            """)
    int append(Decision decision);

    // 以本人成功记录为主表。关联失效时保留异常行，由读取服务阻止返回残缺历史。
    @Select("""
            SELECT r.request_id,r.decided_at,r.source_appointment_id,r.new_appointment_id,r.target_slot_id,
                   a.patient_id,p.display_name,s.doctor_id,d.name,a.slot_id,s.service_date,s.period,
                   t.service_date AS target_date,t.period AS target_period,b.status,
                   IF(a.status='CANCELLED' AND a.cancelled_by='PATIENT' AND b.patient_id=a.patient_id
                      AND b.slot_id=r.target_slot_id AND t.doctor_id=s.doctor_id AND s.id<>t.id
                      AND p.id IS NOT NULL AND d.id IS NOT NULL,1,0) AS valid
              FROM appointment_reschedule r
              LEFT JOIN appointment a ON a.id=r.source_appointment_id AND a.owner_user_id=r.owner_user_id
              LEFT JOIN appointment b ON b.id=r.new_appointment_id AND b.owner_user_id=r.owner_user_id
              LEFT JOIN patient_profile p ON p.id=a.patient_id AND p.owner_user_id=r.owner_user_id
              LEFT JOIN clinic_slot s ON s.id=a.slot_id
              LEFT JOIN clinic_slot t ON t.id=b.slot_id
              LEFT JOIN staff d ON d.id=s.doctor_id
             WHERE r.owner_user_id=#{owner} AND r.outcome='SUCCEEDED'
             ORDER BY r.decided_at DESC,r.id DESC
            """)
    @ConstructorArgs({
            @Arg(column="request_id", javaType=String.class),
            @Arg(column="decided_at", javaType=LocalDateTime.class),
            @Arg(column="source_appointment_id", javaType=long.class),
            @Arg(column="new_appointment_id", javaType=long.class),
            @Arg(column="target_slot_id", javaType=long.class),
            @Arg(column="patient_id", javaType=long.class),
            @Arg(column="display_name", javaType=String.class),
            @Arg(column="doctor_id", javaType=long.class),
            @Arg(column="name", javaType=String.class),
            @Arg(column="slot_id", javaType=long.class),
            @Arg(column="service_date", javaType=LocalDate.class),
            @Arg(column="period", javaType=SlotPeriod.class),
            @Arg(column="target_date", javaType=LocalDate.class),
            @Arg(column="target_period", javaType=SlotPeriod.class),
            @Arg(column="status", javaType=String.class),
            @Arg(column="valid", javaType=boolean.class)
    })
    List<Link> links(long owner);
}
