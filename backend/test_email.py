from email_utils import send_notification

result = send_notification(
    "multidocument.framework@gmail.com",
    "Multi-Document Framework Test",
    "Congratulations! Gmail integration is working successfully."
)

print("Test result:", result)