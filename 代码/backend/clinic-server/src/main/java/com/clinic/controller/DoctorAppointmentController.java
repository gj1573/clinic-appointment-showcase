package com.clinic.controller;

import com.clinic.auth.AuthInterceptor;
import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.Result;
import com.clinic.model.Appointment;
import com.clinic.service.AppointmentService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** 医生接诊入口。以登录医生 ID 查询指定日期的名单，接诊操作限定在开诊当天。 */
@RestController
@RequestMapping("/api/doctor/appointments")
@RequireRole(Identity.Role.DOCTOR)
public class DoctorAppointmentController {
    private final AppointmentService appointments;

    public DoctorAppointmentController(AppointmentService appointments) {
        this.appointments = appointments;
    }

    @GetMapping
    public Result<List<Appointment>> list(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                          @RequestParam("date") String date) {
        return Result.success(appointments.listForDoctor(identity.id(), date));
    }

    @PostMapping("/{id}/see")
    public Result<Appointment> see(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                   @PathVariable("id") long id) {
        return Result.success(appointments.see(identity.id(), id));
    }
}
