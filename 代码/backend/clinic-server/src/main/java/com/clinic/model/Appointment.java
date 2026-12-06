package com.clinic.model;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.LocalDate;
import java.time.OffsetDateTime;

/** 预约查询和接口返回对象。SQL 提供预约状态和关联资料，开始时间由日期与时段推导。 */
public record Appointment(long id, long patientId, String patientName, long slotId,
                          String doctorName, String departmentName, LocalDate date,
                          SlotPeriod period, String status) {
    @JsonProperty
    @JsonFormat(pattern = "uuuu-MM-dd'T'HH:mm:ssXXX")
    public OffsetDateTime startsAt() {
        return period.startsAt(date);
    }
}
