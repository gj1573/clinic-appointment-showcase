package com.clinic.common;

/** 统一 JSON 响应结构。HTTP 状态表达请求结果，code、msg 和 data 供两端共同解析。 */
public record Result<T>(int code, String msg, T data) {
    public static <T> Result<T> success(T data) {
        return new Result<>(1, null, data);
    }

    public static Result<Void> error(String message) {
        return new Result<>(0, message, null);
    }
}
