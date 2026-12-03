# Docling (docling-serve) за документите, с OCR на кирилица.
# В официалния образ няма модел за кирилица, а Docling не тегли модели, докато работи.
# Затова моделът се сваля тук, при build, и после всичко работи без мрежа.
ARG DOCLING_IMAGE=quay.io/docling-project/docling-serve-cpu:latest
FROM ${DOCLING_IMAGE}

RUN docling-tools models download rapidocr --rapidocr-backend-lang onnxruntime:cyrillic -o /opt/app-root/src/.cache/docling/models
