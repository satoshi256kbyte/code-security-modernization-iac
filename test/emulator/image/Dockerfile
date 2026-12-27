# AWS Emulator のコンテナイメージ。AWS の公式ドキュメント「Getting started with Docker」の Dockerfile をそのまま使い、
# rpm の URL だけを引数（RPM_URL）にした。scripts/test.sh がビルドする
FROM public.ecr.aws/amazonlinux/amazonlinux:2023-minimal
ARG RPM_URL
ADD ${RPM_URL} /tmp/aws-emulator.rpm
RUN rpm -i /tmp/aws-emulator.rpm && rm /tmp/aws-emulator.rpm \
    && mkdir -p /home/emulator && chown 1000 /home/emulator
USER 1000
ENV HOME=/home/emulator EMULATOR_BIND_ADDRESS=0.0.0.0
ENTRYPOINT ["aws-emulator"]
