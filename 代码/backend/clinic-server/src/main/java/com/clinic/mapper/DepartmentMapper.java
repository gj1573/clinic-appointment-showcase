package com.clinic.mapper;

import com.clinic.model.Department;
import org.apache.ibatis.annotations.Arg;
import org.apache.ibatis.annotations.ConstructorArgs;
import org.apache.ibatis.annotations.Select;

import java.util.List;

public interface DepartmentMapper {
    @Select("SELECT id, name FROM department ORDER BY id")
    @ConstructorArgs({
            @Arg(column = "id", javaType = long.class, id = true),
            @Arg(column = "name", javaType = String.class)
    })
    List<Department> list();
}
