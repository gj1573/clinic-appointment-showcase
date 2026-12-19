package com.clinic.model;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.LocalDate;
import java.time.OffsetDateTime;

/** 排班查询和接口返回对象。capacity 是发布容量，remaining 是当前余号。 */
public record ClinicSlot(long id, long doctorId, String doctorName, long departmentId, String departmentName,
                         LocalDate date, SlotPeriod period, int capacity, int remaining) {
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
