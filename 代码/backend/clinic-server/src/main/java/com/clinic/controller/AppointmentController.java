package com.clinic.controller;

import com.clinic.auth.AuthInterceptor;
import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.ApiException;
import com.clinic.common.Result;
import com.clinic.common.StrictTextDeserializer;
import com.clinic.model.Appointment;
import com.clinic.service.AppointmentService;
import com.clinic.service.VisitService;
import com.clinic.common.RequestKey;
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

/** 患者预约入口。当前账号来自鉴权拦截器，就诊人归属和号源由服务层校验。 */
@RestController
@RequestMapping("/api/user/appointments")
@RequireRole(Identity.Role.PATIENT)
public class AppointmentController {
    private final AppointmentService appointments;
    private final VisitService visits;

    public AppointmentController(AppointmentService appointments, VisitService visits) {
        this.visits = visits;
        this.appointments = appointments;
    }

    @GetMapping
    public Result<List<Appointment>> list(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity) {
        return Result.success(appointments.list(identity.id()));
    }

    @PostMapping("/{id}/confirm")
    public Result<Appointment> confirm(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                       @PathVariable("id") long id, @RequestBody(required = false) JsonNode body) {
        if (body != null) throw new ApiException(HttpStatus.BAD_REQUEST, "确认预约无需请求体");
        return Result.success(appointments.confirm(identity.id(), id));
    }

    @PostMapping("/{id}/cancel")
    public Result<Appointment> cancel(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                      @PathVariable("id") long id) {
        return Result.success(appointments.cancel(identity.id(), id));
    }

    @PostMapping
    public Result<Appointment> book(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                    @RequestBody BookingInput body) {
        long patientId = body.requirePatient();
        long slotId = body.requireSlot();
        return Result.success(appointments.book(identity.id(), patientId, slotId, RequestKey.parse(body.requestId())));
    }

    private static long positiveId(JsonNode value, String message) {
        if (value != null && value.isIntegralNumber() && value.canConvertToLong() && value.longValue() > 0) {
            return value.longValue();
        }
        throw new ApiException(HttpStatus.BAD_REQUEST, message);
    }

    @GetMapping("/{id}")
    public Result<Appointment> detail(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                      @PathVariable("id") long id) {
        return Result.success(visits.detail(identity.id(), id));
    }

    @PostMapping("/{id}/check-in")
    public Result<Appointment> checkIn(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                       @PathVariable("id") long id) {
        return Result.success(visits.checkIn(identity.id(), id));
    }

    @PostMapping("/{id}/requeue")
    public Result<Appointment> requeue(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                       @PathVariable("id") long id, @RequestBody JsonNode body) {
        VisitInput input = VisitInput.parse(body);
        return Result.success(visits.requeue(identity.id(), id, input.requestId(), input.round()));
    }

    public record BookingInput(JsonNode patientId, JsonNode slotId,
                               @JsonDeserialize(using = StrictTextDeserializer.class) String requestId) {
        long requirePatient() { return positiveId(patientId, "就诊人 ID 须为正整数"); }
        long requireSlot() { return positiveId(slotId, "排班 ID 须为正整数"); }
    }
}
