package com.clinic.model;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;

/** 预约查询和接口返回对象。SQL 提供预约状态和关联资料，开始时间由日期与时段推导。 */
public record Appointment(long id, long patientId, String patientName, long slotId,
                          String doctorName, String departmentName, LocalDate date,
                          SlotPeriod period, String status, Ticket queue) {
    public record Ticket(int number, String status, int round, OffsetDateTime checkedInAt) {}

    // LEFT JOIN 为空时保留 null，尤其是升级前已接诊的预约。
    public Appointment(long id, long patientId, String patientName, long slotId, String doctorName,
                       String departmentName, LocalDate date, SlotPeriod period, String status,
                       Integer number, String queueStatus, Integer round, LocalDateTime checkedInAt) {
        this(id, patientId, patientName, slotId, doctorName, departmentName, date, period, status,
                number == null ? null : new Ticket(number, queueStatus, round,
                        checkedInAt.atZone(SlotPeriod.HOSPITAL_ZONE).toOffsetDateTime()));
    }

    @JsonProperty
    @JsonFormat(pattern = "uuuu-MM-dd'T'HH:mm:ssXXX")
    public OffsetDateTime startsAt() {
        return period.startsAt(date);
    }
}
