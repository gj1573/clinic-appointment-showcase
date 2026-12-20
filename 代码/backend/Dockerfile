FROM eclipse-temurin:17-jre-alpine
WORKDIR /app
COPY clinic-server/target/clinic-server-1.0.0-SNAPSHOT.jar /app/clinic.jar
USER 10001:10001
EXPOSE 8091
ENTRYPOINT ["java","-Dfile.encoding=UTF-8","-jar","/app/clinic.jar"]
