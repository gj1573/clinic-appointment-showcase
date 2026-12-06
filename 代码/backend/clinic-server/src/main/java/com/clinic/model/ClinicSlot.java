package com.clinic.model;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.LocalDate;
import java.time.OffsetDateTime;

public record ClinicSlot(long id, long doctorId, String doctorName, long departmentId, String departmentName,
                         LocalDate date, SlotPeriod period, int capacity, int remaining) {
    @JsonProperty
    @JsonFormat(pattern = "uuuu-MM-dd'T'HH:mm:ssXXX")
    public OffsetDateTime startsAt() {
        return period.startsAt(date);
    }
}
