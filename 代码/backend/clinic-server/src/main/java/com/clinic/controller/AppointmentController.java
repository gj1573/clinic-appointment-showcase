package com.clinic.controller;

import com.clinic.auth.AuthInterceptor;
import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.ApiException;
import com.clinic.common.Result;
import com.clinic.common.StrictTextDeserializer;
import com.clinic.model.Appointment;
import com.clinic.service.AppointmentService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/** 患者预约入口。当前账号来自鉴权拦截器，就诊人归属和号源由服务层校验。 */
@RestController
@RequestMapping("/api/user/appointments")
@RequireRole(Identity.Role.PATIENT)
public class AppointmentController {
    private final AppointmentService appointments;

    public AppointmentController(AppointmentService appointments) {
        this.appointments = appointments;
    }

    @GetMapping
    public Result<List<Appointment>> list(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity) {
        return Result.success(appointments.list(identity.id()));
    }

    @PostMapping("/{id}/cancel")
    public Result<Appointment> cancel(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                      @PathVariable("id") long id) {
        return Result.success(appointments.cancel(identity.id(), id));
    }

    @PostMapping
    public Result<Appointment> book(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                    @RequestBody BookingInput body) {
        long patientId = positiveId(body.patientId(), "就诊人 ID 须为正整数");
        long slotId = positiveId(body.slotId(), "排班 ID 须为正整数");
        return Result.success(appointments.book(identity.id(), patientId, slotId, requestId(body.requestId())));
    }

    private static long positiveId(JsonNode value, String message) {
        if (value != null && value.isIntegralNumber() && value.canConvertToLong() && value.longValue() > 0) {
            return value.longValue();
        }
        throw new ApiException(HttpStatus.BAD_REQUEST, message);
    }

    // 将 UUID 统一成标准字符串，让同一个请求键始终能用相同的数据库键查找。
    private static String requestId(String value) {
        if (value != null && value.length() == 36) {
            try {
                String canonical = UUID.fromString(value).toString();
                if (canonical.equalsIgnoreCase(value)) return canonical;
            } catch (IllegalArgumentException ignored) {
                // 解析失败时统一使用下方的参数错误响应。
            }
        }
        throw new ApiException(HttpStatus.BAD_REQUEST, "请求键须为有效的 UUID");
    }

    public record BookingInput(JsonNode patientId, JsonNode slotId,
                               @JsonDeserialize(using = StrictTextDeserializer.class) String requestId) {
    }
}
