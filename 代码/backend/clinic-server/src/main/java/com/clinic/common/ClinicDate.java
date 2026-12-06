package com.clinic.common;

import org.springframework.http.HttpStatus;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;

public final class ClinicDate {
    private ClinicDate() {
    }

    public static LocalDate parse(String value) {
        if (value != null && value.matches("[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}")) {
            try {
                return LocalDate.parse(value);
            } catch (DateTimeParseException ignored) {
                // Invalid calendar date.
            }
        }
        throw new ApiException(HttpStatus.BAD_REQUEST, "日期须为有效的 YYYY-MM-DD");
    }
}
