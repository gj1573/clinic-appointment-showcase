package com.clinic.controller;

import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.Result;
import com.clinic.mapper.ReminderMapper;
import com.clinic.service.ReminderService;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/admin/slots/{slotId}/reminders")
public class ReminderController {
    private final ReminderService reminders;

    public ReminderController(ReminderService reminders) {
        this.reminders = reminders;
    }

    @GetMapping
    @RequireRole(Identity.Role.ADMIN)
    public Result<List<ReminderMapper.Entry>> list(@PathVariable("slotId") long id) {
        return Result.success(reminders.list(id));
    }

    @PostMapping("/retry")
    @RequireRole(Identity.Role.ADMIN)
    public Result<Integer> retry(@PathVariable("slotId") long id,
                                 @RequestParam(name = "eventId", required = false) Long eventId) {
        return Result.success(reminders.retry(id, eventId));
    }
}
