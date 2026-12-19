package com.clinic.controller;

import com.clinic.common.ApiException;
import com.clinic.common.RequestKey;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.HttpStatus;

record VisitInput(String requestId, int round) {
    static VisitInput parse(JsonNode body) {
        return new VisitInput(RequestKey.parse(body.path("requestId").textValue()), round(body, 2));
    }

    static int round(JsonNode body, int fields) {
        JsonNode number = body.path("round");
        if (body.size() != fields || !number.isIntegralNumber() || !number.canConvertToInt() || number.intValue() <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "请按约定提交参数，轮次须为正整数");
        }
        return number.intValue();
    }
}
