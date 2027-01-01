"""Asks the portal from outside the office whether it answers, once a minute, and tells CloudWatch.

Runs as the AWS Lambda function glr-prod-uptime-check. See ops/onprem/README.md "Error alerts (AWS)".

A visitor who is not signed in gets 401 and an X-Correlation-Id header from the backend. Seeing both at the
website's own address proves that Vercel, Cloudflare, the tunnel, nginx and the backend all work. Each call
leaves one anonymous session in hr.spring_session, which the backend drops after 30 minutes.

Settings (environment variables):
  CHECK_URL         what a browser would call, through the website
  DIRECT_URL        the same path at the API's own address; asked only after a failure, to show where it broke
  METRIC_NAMESPACE  where SiteUp goes: 1 when the portal answered, 0 when it did not

The function's time limit must stay at 60 seconds or more: an address that never answers costs 5 seconds for each
IP it resolves to, and a failed run asks three times.
"""
import os
import urllib.error
import urllib.request

import boto3

CHECK_URL = os.environ["CHECK_URL"]
DIRECT_URL = os.environ.get("DIRECT_URL", "")
NAMESPACE = os.environ["METRIC_NAMESPACE"]

cloudwatch = boto3.client("cloudwatch")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    # A redirect means something other than the backend answered, so it counts as a failure.
    def redirect_request(self, *args, **kwargs):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def ask(url):
    """Returns (answered by the backend, a short description for the log)."""
    request = urllib.request.Request(url, headers={"User-Agent": "glr-uptime-check"})
    try:
        with _opener.open(request, timeout=5) as response:
            status, headers = response.status, response.headers
    except urllib.error.HTTPError as error:
        status, headers = error.code, error.headers
    except Exception as error:  # timeout, DNS, TLS, connection refused
        return False, type(error).__name__
    from_backend = headers.get("X-Correlation-Id") is not None
    return status == 401 and from_backend, f"{status}{'' if from_backend else ' (not from the backend)'}"


def handler(event, context):
    up, seen = ask(CHECK_URL)
    if not up:
        up, seen_again = ask(CHECK_URL)  # once more, so one lost request does not count as down
    # Before the extra question below, so the number is in even if that one runs out of time.
    cloudwatch.put_metric_data(
        Namespace=NAMESPACE,
        MetricData=[{"MetricName": "SiteUp", "Value": 1 if up else 0, "Unit": "Count"}],
    )
    if not up:
        direct = ask(DIRECT_URL)[1] if DIRECT_URL else "not asked"
        # Printed only on a failure, to keep this function's own log nearly empty.
        print(f"DOWN: the website answered {seen}, then {seen_again}; the API address answered {direct}")
    return {"up": up}
