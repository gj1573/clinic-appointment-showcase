package com.clinic.model;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.LocalDate;
import java.time.OffsetDateTime;

public record Appointment(long id, long patientId, String patientName, long slotId,
                          String doctorName, String departmentName, LocalDate date,
                          SlotPeriod period, String status) {
    @JsonProperty
    @JsonFormat(pattern = "uuuu-MM-dd'T'HH:mm:ssXXX")
    public OffsetDateTime startsAt() {
        return period.startsAt(date);
    }
}
