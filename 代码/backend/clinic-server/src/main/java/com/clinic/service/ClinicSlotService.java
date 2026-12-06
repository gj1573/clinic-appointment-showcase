package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.common.ClinicDate;
import com.clinic.mapper.ClinicSlotMapper;
import com.clinic.mapper.DepartmentMapper;
import com.clinic.mapper.StaffMapper;
import com.clinic.model.ClinicSlot;
import com.clinic.model.Department;
import com.clinic.model.Doctor;
import com.clinic.model.SlotPeriod;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/** 处理排班发布和不同角色的排班查询，以医院时钟判断时段有没有开始。 */
@Service
public class ClinicSlotService {
    private final ClinicSlotMapper slots;
    private final StaffMapper staff;
    private final DepartmentMapper departments;
    private final Clock clock;

    public ClinicSlotService(ClinicSlotMapper slots, StaffMapper staff, DepartmentMapper departments, Clock clock) {
        this.slots = slots;
        this.staff = staff;
        this.departments = departments;
        this.clock = clock;
    }

    public List<Department> listDepartments() {
        return departments.list();
    }

    public List<Doctor> listDoctors() {
        return staff.listDoctors();
    }

    @Transactional
    public ClinicSlot publish(long doctorId, String dateText, String periodText, int capacity) {
        LocalDate date = ClinicDate.parse(dateText);
        SlotPeriod period = parsePeriod(periodText);
        if (capacity <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "容量须为正整数");
        }
        if (staff.findDoctor(doctorId) == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "医生不存在");
        }
        if (!period.startsAt(date).toInstant().isAfter(clock.instant())) {
            throw new ApiException(HttpStatus.CONFLICT, "该时段已开始");
        }
        try {
            // 医生、日期和时段组成唯一键，由数据库裁定两个并发发布请求。
            slots.insert(doctorId, date, period, capacity);
        } catch (DuplicateKeyException exception) {
            throw new ApiException(HttpStatus.CONFLICT, "该医生同一时段已经发布");
        }
        return slots.find(doctorId, date, period);
    }

    public List<ClinicSlot> listAdminSlots(String date) {
        return slots.listByDate(ClinicDate.parse(date));
    }

    public List<ClinicSlot> listPatientSlots(long departmentId, String date) {
        if (departmentId <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "科室 ID 须为正整数");
        }
        List<ClinicSlot> schedule = slots.listByDepartment(departmentId, ClinicDate.parse(date));
        // 患者端只展示未开始的排班。余号为零的排班仍会返回，便于页面展示约满状态。
        Instant now = clock.instant();
        return schedule.stream().filter(slot -> slot.startsAt().toInstant().isAfter(now)).toList();
    }

    private static SlotPeriod parsePeriod(String value) {
        if ("AM".equals(value)) return SlotPeriod.AM;
        if ("PM".equals(value)) return SlotPeriod.PM;
        throw new ApiException(HttpStatus.BAD_REQUEST, "时段须为 AM 或 PM");
    }
}
