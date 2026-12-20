package com.clinic.controller;

import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.Result;
import com.clinic.model.ClinicSlot;
import com.clinic.model.Department;
import com.clinic.service.ClinicSlotService;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** 为患者的选号页面提供科室选项和指定科室、日期下的排班。 */
@RestController
@RequestMapping("/api/user")
@RequireRole(Identity.Role.PATIENT)
public class PatientSlotController {
    private final ClinicSlotService slots;

    private final boolean confirmationRequired;

    public PatientSlotController(ClinicSlotService slots,
                                 @Value("${clinic.booking.confirmation-enabled}") boolean confirmationRequired) {
        this.slots = slots;
        this.confirmationRequired = confirmationRequired;
    }

    @GetMapping("/departments")
    public Result<List<Department>> departments() {
        return Result.success(slots.listDepartments());
    }

    public record PatientSlot(@JsonUnwrapped ClinicSlot slot, boolean confirmationRequired) {}

    @GetMapping("/slots")
    public Result<List<PatientSlot>> list(@RequestParam("departmentId") long departmentId,
                                      @RequestParam("date") String date) {
        return Result.success(slots.listPatientSlots(departmentId, date).stream()
                .map(slot -> new PatientSlot(slot, confirmationRequired)).toList());
    }
}
