# One image for every TicketRace Python component (services, tests, tools).
# Each compose service picks its entry point with `command:`.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --disable-pip-version-check -r requirements.txt

# shared library and services become top-level packages: /app/trcommon, /app/order_service, ...
COPY libs/ /app/
COPY services/ /app/
COPY contracts/ /app/contracts/
COPY tools/ /app/tools/
COPY tests/ /app/tests/
COPY pytest.ini /app/pytest.ini

RUN useradd --uid 10001 --no-create-home app && mkdir -p /evidence && chown app /evidence
USER app
EXPOSE 8000
