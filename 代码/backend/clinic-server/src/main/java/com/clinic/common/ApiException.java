package com.clinic.common;

import org.springframework.http.HttpStatus;

/** 业务拒绝时携带 HTTP 状态与可直接展示的提示，由统一异常处理器转换为响应。 */
public class ApiException extends RuntimeException {
    private final HttpStatus status;

    public ApiException(HttpStatus status, String message) {
        super(message);
        this.status = status;
    }

    public HttpStatus status() {
        return status;
    }
}
