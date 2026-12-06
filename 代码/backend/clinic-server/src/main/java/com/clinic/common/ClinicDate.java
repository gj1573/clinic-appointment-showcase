package com.clinic.common;

import org.springframework.http.HttpStatus;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;

/** 统一解析接口中的日期，先检查 YYYY-MM-DD 格式，再校验日期在日历中是否存在。 */
public final class ClinicDate {
    private ClinicDate() {
    }

    public static LocalDate parse(String value) {
        if (value != null && value.matches("[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}")) {
            try {
                return LocalDate.parse(value);
            } catch (DateTimeParseException ignored) {
                // 格式正确但日期不存在，例如 2 月 30 日，统一走下方的参数错误响应。
            }
        }
        throw new ApiException(HttpStatus.BAD_REQUEST, "日期须为有效的 YYYY-MM-DD");
    }
}
