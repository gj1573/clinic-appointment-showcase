package com.clinic.common;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.deser.std.StdScalarDeserializer;

import java.io.IOException;

/** 要求指定字段在 JSON 中以字符串传入，避免数字或布尔值被 Jackson 隐式转换成文本。 */
public class StrictTextDeserializer extends StdScalarDeserializer<String> {
    public StrictTextDeserializer() {
        super(String.class);
    }

    @Override
    public String deserialize(JsonParser parser, DeserializationContext context) throws IOException {
        if (!parser.hasToken(JsonToken.VALUE_STRING)) {
            return context.reportInputMismatch(String.class, "请求字段须为字符串");
        }
        return parser.getText();
    }
}
