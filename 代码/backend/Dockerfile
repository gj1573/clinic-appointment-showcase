FROM maven:3.9.11-eclipse-temurin-17 AS build
WORKDIR /src
COPY pom.xml ./
COPY clinic-server/pom.xml clinic-server/
COPY clinic-server/src/main clinic-server/src/main
RUN --mount=type=cache,target=/root/.m2 \
    mvn -B -ntp -Dmaven.test.skip=true package

FROM eclipse-temurin:17-jre-alpine
WORKDIR /app
COPY --from=build /src/clinic-server/target/clinic-server-*.jar /app/clinic.jar
USER 10001:10001
EXPOSE 8091
ENTRYPOINT ["java","-Dfile.encoding=UTF-8","-jar","/app/clinic.jar"]
