# FamilyFi as a Home Assistant app: the FamilyFi release image, with a PostgreSQL server beside it,
# since an app is one container. The release workflow passes the exact release it promotes, by digest.
ARG FAMILYFI_IMAGE=ghcr.io/nickberardi/familyfi:latest
FROM ${FAMILYFI_IMAGE}
USER root
# The release image already trusts the PostgreSQL apt repository for its client (docker/Dockerfile).
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-18 \
  && rm -rf /var/lib/apt/lists/* /var/log/apt/* /var/log/dpkg.log /var/cache/debconf/*-old \
  && rm -rf /var/lib/postgresql/18/main /etc/postgresql/18/main \
  && /usr/lib/postgresql/18/bin/postgres --version
COPY --chmod=755 run.sh /usr/local/bin/familyfi-ha
COPY --chmod=755 dump.sh /usr/local/bin/familyfi-ha-dump
# FamilyFi's settings and keys live in Home Assistant's storage for the app, which backups keep.
RUN rm -rf /var/lib/familyfi/data && ln -s /data/familyfi /var/lib/familyfi/data
ENV FAMILYFI_HOME_ASSISTANT_APP=1 \
  DB_MODE=bundled \
  DB_HOST=127.0.0.1 \
  POSTGRES_PORT=5432 \
  POSTGRES_DB=familyfi \
  POSTGRES_USER=familyfi \
  FAMILYFI_REMOTE_ACCESS_PORT=7002
ENTRYPOINT ["/usr/local/bin/familyfi-ha"]
