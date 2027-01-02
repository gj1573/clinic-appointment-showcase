package com.clinic.service;

import java.time.LocalDateTime;

final class ReschedulePolicy {
    private ReschedulePolicy() {}

    static long[] order(long source, long target) {
        return source == target ? new long[]{source} : new long[]{Math.min(source, target), Math.max(source, target)};
    }

    static boolean before(LocalDateTime now, LocalDateTime first, LocalDateTime second) {
        return now.isBefore(first) && now.isBefore(second);
    }

    static String internalKey(String key) {
        return "r-" + key.replace("-", "");
    }

    enum Rejection {
        SOURCE_INELIGIBLE("原预约已不可改签，请刷新预约"),
        SAME_SLOT("请选择其他排班"),
        TARGET_NOT_FOUND("目标排班不存在"),
        DIFFERENT_DOCTOR("仅可改签至同一医生的排班"),
        TARGET_UNAVAILABLE("目标排班已停诊、开诊或收诊，请重新选择"),
        ALREADY_OCCUPIED("该就诊人已有目标排班的有效预约"),
        TARGET_FULL("目标排班已满，请重新选择");

        final String message;
        Rejection(String message) { this.message = message; }
        int http() { return this == TARGET_NOT_FOUND ? 404 : 409; }
    }
}
