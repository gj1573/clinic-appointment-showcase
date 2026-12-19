package com.clinic.model;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;

/** 排班查询和接口返回对象。capacity 是发布容量，remaining 是当前余号。 */
public record ClinicSlot(long id, long doctorId, String doctorName, long departmentId, String departmentName,
                         LocalDate date, SlotPeriod period, int capacity, int remaining, String status) {
    // 满号不影响患者查号或管理员停诊，两者都要求排班开放且尚未开诊。
    public boolean openBeforeStart(Instant now) {
        return "OPEN".equals(status) && now.isBefore(startsAt().toInstant());
    }

    @JsonProperty
    @JsonFormat(pattern = "uuuu-MM-dd'T'HH:mm:ssXXX")
    public OffsetDateTime startsAt() {
        return period.startsAt(date);
    }

    @JsonProperty
    @JsonFormat(pattern = "uuuu-MM-dd'T'HH:mm:ssXXX")
    public OffsetDateTime endsAt() {
        return period.endsAt(date);
    }
}
