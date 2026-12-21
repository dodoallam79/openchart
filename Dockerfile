# OpenChart in a minimal container. Rattle compiles to one static x86-64 Linux binary
# with no libc dependency, so the final image holds only the executable.
#
#   bazel build //crates/server:openchart
#   mkdir -p build && cp -L bazel-bin/crates/server/openchart build/openchart
#   docker build -t openchart .
#   docker run --rm -p 127.0.0.1:8080:8080 openchart
FROM scratch
COPY build/openchart /openchart
ENV OPENCHART_HOST=0.0.0.0 OPENCHART_PORT=8080
EXPOSE 8080
ENTRYPOINT ["/openchart"]
