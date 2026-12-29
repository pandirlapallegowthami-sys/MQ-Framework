import os
import smtplib
from pathlib import Path
from email.message import EmailMessage
from dotenv import load_dotenv

# Load .env from the main project folder
BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

SMTP_EMAIL = os.getenv("SMTP_EMAIL")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD")


def send_notification(to_email, subject, body):

    if not SMTP_EMAIL or not SMTP_PASSWORD:
        print("SMTP credentials are missing.")
        return False

    try:
        message = EmailMessage()
        message["Subject"] = subject
        message["From"] = SMTP_EMAIL
        message["To"] = to_email
        message.set_content(body)

        with smtplib.SMTP("smtp.gmail.com", 587) as server:
            server.starttls()
            server.login(SMTP_EMAIL, SMTP_PASSWORD)
            server.send_message(message)

        print(f"Notification sent to {to_email}")
        return True

    except Exception as error:
        print(f"Email sending failed: {error}")
        return False