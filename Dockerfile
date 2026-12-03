FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates texlive-latex-base texlive-latex-recommended \
    texlive-latex-extra texlive-pictures texlive-lang-other \
    texlive-fonts-recommended poppler-utils \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY . .
RUN mkdir -p /app/data && pdflatex --version && kpsewhich vietnamese.ldf && kpsewhich t5enc.def
ENV PORT=8080
CMD ["gunicorn","app:app","-c","gunicorn.conf.py"]
