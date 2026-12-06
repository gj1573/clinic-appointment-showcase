package com.clinic.service;

import com.clinic.common.ApiException;
import com.clinic.mapper.PatientMapper;
import com.clinic.model.PatientProfile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.regex.Pattern;

@Service
public class PatientService {
    private static final Pattern EDGE_WHITESPACE = Pattern.compile("(?U)^\\s+|\\s+$");
    private final PatientMapper patients;

    public PatientService(PatientMapper patients) {
        this.patients = patients;
    }

    public PatientProfile add(long ownerUserId, String input) {
        String name = input == null ? "" : EDGE_WHITESPACE.matcher(input).replaceAll("");
        if (name.isEmpty() || name.codePointCount(0, name.length()) > 30) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "就诊人昵称长度须为 1–30 个字符");
        }
        var patient = new PatientMapper.NewPatient(ownerUserId, name);
        patients.insert(patient);
        return new PatientProfile(patient.getId(), name);
    }

    public List<PatientProfile> list(long ownerUserId) {
        return patients.findByOwner(ownerUserId);
    }
}
