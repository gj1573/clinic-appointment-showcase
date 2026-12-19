package com.clinic.model;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;

/** 统一定义医院时区和上午、下午的开诊时间，供接口展示与服务端时间判断共用。 */
public enum SlotPeriod {
    AM(LocalTime.of(9, 0), LocalTime.NOON),
    PM(LocalTime.of(14, 0), LocalTime.of(17, 0));

    public static final ZoneId HOSPITAL_ZONE = ZoneId.of("Asia/Shanghai");
    private final LocalTime start;

    private final LocalTime end;

    SlotPeriod(LocalTime start, LocalTime end) {
        this.start = start;
        this.end = end;
    }

    public LocalTime startTime() {
        return start;
    }

    public OffsetDateTime startsAt(LocalDate date) {
        return date.atTime(start).atZone(HOSPITAL_ZONE).toOffsetDateTime();
    }

    public OffsetDateTime endsAt(LocalDate date) {
        return date.atTime(end).atZone(HOSPITAL_ZONE).toOffsetDateTime();
    }

    public static java.time.LocalDateTime firstFullStart(java.time.LocalDateTime now) {
        for (SlotPeriod period : values()) {
            if (!period.start.isBefore(now.toLocalTime())) return now.toLocalDate().atTime(period.start);
        }
        return now.toLocalDate().plusDays(1).atTime(AM.start);
    }
}
