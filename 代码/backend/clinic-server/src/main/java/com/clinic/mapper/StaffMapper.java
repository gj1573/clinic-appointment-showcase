package com.clinic.mapper;

import com.clinic.model.Doctor;
import com.clinic.model.StaffAccount;
import com.clinic.model.StaffRole;
import org.apache.ibatis.annotations.Arg;
import org.apache.ibatis.annotations.ConstructorArgs;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.ResultMap;
import org.apache.ibatis.annotations.Results;
import org.apache.ibatis.annotations.Select;

import java.util.List;

public interface StaffMapper {
    String DOCTORS = """
            SELECT s.id, s.name, d.id AS department_id, d.name AS department_name
            FROM staff s JOIN department d ON d.id = s.department_id
            WHERE s.role = 'DOCTOR'
            """;

    @Select(DOCTORS + " ORDER BY s.id")
    @Results(id = "doctor")
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class, id = true),
            @Arg(column = "name", javaType = String.class),
            @Arg(column = "department_id", javaType = long.class),
            @Arg(column = "department_name", javaType = String.class)
    })
    List<Doctor> listDoctors();

    @Select(DOCTORS + " AND s.id = #{id}")
    @ResultMap("doctor")
    Doctor findDoctor(long id);

    @Select("SELECT id, password_hash, role, name, demo_account FROM staff WHERE username = #{username}")
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class, id = true),
            @Arg(column = "password_hash", javaType = String.class),
            @Arg(column = "role", javaType = StaffRole.class),
            @Arg(column = "name", javaType = String.class),
            @Arg(column = "demo_account", javaType = boolean.class)
    })
    StaffAccount findByUsername(String username);

    @Insert("""
            INSERT INTO staff (username, password_hash, role, name, department_id, demo_account)
            VALUES (#{username}, #{passwordHash}, #{role}, #{name},
                    (SELECT id FROM department WHERE name = #{department}), TRUE)
            ON DUPLICATE KEY UPDATE id = staff.id
            """)
    void seedDemo(@Param("username") String username, @Param("passwordHash") String passwordHash,
                  @Param("role") StaffRole role, @Param("name") String name,
                  @Param("department") String department);
}
