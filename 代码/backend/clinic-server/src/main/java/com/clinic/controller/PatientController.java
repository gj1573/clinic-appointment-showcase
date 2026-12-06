package com.clinic.controller;

import com.clinic.auth.AuthInterceptor;
import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.Result;
import com.clinic.common.StrictTextDeserializer;
import com.clinic.model.PatientProfile;
import com.clinic.service.PatientService;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** 管理当前登录账号的就诊人档案。新增和查询都以令牌中的账号 ID 为准。 */
@RestController
@RequestMapping("/api/user/patients")
@RequireRole(Identity.Role.PATIENT)
public class PatientController {
    private final PatientService patients;

    public PatientController(PatientService patients) {
        this.patients = patients;
    }

    @GetMapping
    public Result<List<PatientProfile>> list(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity) {
        return Result.success(patients.list(identity.id()));
    }

    @PostMapping
    public Result<PatientProfile> add(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                                      @RequestBody PatientInput body) {
        return Result.success(patients.add(identity.id(), body.displayName()));
    }

    public record PatientInput(@JsonDeserialize(using = StrictTextDeserializer.class) String displayName) {
    }
}
