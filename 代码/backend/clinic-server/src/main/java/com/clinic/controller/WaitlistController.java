package com.clinic.controller;

import com.clinic.auth.AuthInterceptor;
import com.clinic.auth.Identity;
import com.clinic.auth.RequireRole;
import com.clinic.common.RequestKey;
import com.clinic.common.Result;
import com.clinic.mapper.WaitlistMapper;
import com.clinic.service.WaitlistService;
import com.clinic.service.WaitlistService.Item;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequireRole(Identity.Role.PATIENT)
public class WaitlistController {
    private final WaitlistService waitlist;

    public WaitlistController(WaitlistService waitlist) {
        this.waitlist = waitlist;
    }

    @PostMapping("/api/user/waitlist")
    public Result<Item> join(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                             @RequestBody AppointmentController.BookingInput body) {
        return Result.success(waitlist.join(identity.id(), body.requirePatient(), body.requireSlot(),
                RequestKey.parse(body.requestId())));
    }

    @GetMapping("/api/user/waitlist")
    public Result<List<Item>> list(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity) {
        return Result.success(waitlist.list(identity.id()));
    }

    @PostMapping("/api/user/waitlist/{id}/cancel")
    public Result<Item> cancel(@RequestAttribute(AuthInterceptor.CURRENT_IDENTITY) Identity identity,
                               @PathVariable("id") long id) {
        return Result.success(waitlist.cancel(identity.id(), id));
    }

    @RequireRole(Identity.Role.ADMIN)
    @GetMapping("/api/admin/slots/{id}/waitlist")
    public Result<WaitlistMapper.Counts> counts(@PathVariable("id") long id) {
        return Result.success(waitlist.counts(id));
    }
}
