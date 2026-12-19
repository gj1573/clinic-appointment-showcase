package com.clinic.controller;

import com.clinic.auth.AuthInterceptor;
import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.Result;
import com.clinic.model.Appointment;
import com.clinic.service.AppointmentService;
import com.clinic.service.VisitService;
import com.clinic.common.RequestKey;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.web.bind.annotation.RequestBody;
import java.util.List;

/** 医生接诊入口。以登录医生 ID 查询指定日期的名单，接诊操作限定在开诊当天。 */
@RestController
@RequestMapping("/api/doctor")
@RequireRole(Identity.Role.DOCTOR)
public class DoctorAppointmentController {
    private final AppointmentService appointments;
    private final VisitService visits;

    public DoctorAppointmentController(AppointmentService appointments, VisitService visits) {
        this.visits = visits;
        this.appointments = appointments;
    }

    @GetMapping("/appointments")
    public Result<List<Appointment>> list(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                          @RequestParam("date") String date) {
        return Result.success(appointments.listForDoctor(identity.id(), date));
    }

    @PostMapping("/appointments/{id}/see")
    public Result<Appointment> see(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                   @PathVariable("id") long id, @RequestBody(required = false) JsonNode body) {
        return Result.success(visits.see(identity.id(), id, body == null ? null : VisitInput.round(body, 1)));
    }

    @PostMapping("/appointments/{id}/miss")
    public Result<Appointment> miss(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                    @PathVariable("id") long id, @RequestBody JsonNode body) {
        VisitInput input = VisitInput.parse(body);
        return Result.success(visits.miss(identity.id(), id, input.requestId(), input.round()));
    }

    @PostMapping("/appointments/{id}/complete")
    public Result<Appointment> complete(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                        @PathVariable("id") long id) {
        return Result.success(visits.complete(identity.id(), id));
    }

    @GetMapping("/slots/{slotId}/queue")
    public Result<VisitService.QueueView> queue(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                                @PathVariable("slotId") long slotId) {
        return Result.success(visits.queue(identity.id(), slotId));
    }

    @PostMapping("/slots/{slotId}/call-next")
    public Result<Appointment> callNext(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                        @PathVariable("slotId") long slotId, @RequestBody JsonNode body) {
        String key = RequestKey.parse(body.size() == 1 ? body.path("requestId").textValue() : null);
        return Result.success(visits.callNext(identity.id(), slotId, key));
    }
}
