from django.db import models


class Facility(models.Model):
    name = models.CharField(max_length=160, unique=True)
    code = models.CharField(max_length=32, blank=True, default="")
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "kmt_facility"

    def __str__(self):
        return self.name


class FacilityBooking(models.Model):
    facility = models.ForeignKey(
        Facility,
        on_delete=models.PROTECT,
        related_name="bookings",
    )
    letter = models.ForeignKey(
        "letters.Letter",
        on_delete=models.CASCADE,
        related_name="facility_bookings",
    )
    org = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.PROTECT,
        related_name="facility_bookings",
    )
    start_date = models.DateField()
    end_date = models.DateField()
    start_time = models.CharField(max_length=16, default="08.00")
    end_time = models.CharField(max_length=16, default="17.00")
    status = models.CharField(max_length=24, default="APPROVED")

    class Meta:
        db_table = "kmt_facility_booking"
        indexes = [models.Index(fields=["facility", "start_date"], name="kmt_fb_fac_dt_idx")]


class CalendarEvent(models.Model):
    letter = models.OneToOneField(
        "letters.Letter",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="calendar_event",
    )
    org = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="calendar_events",
    )
    title = models.CharField(max_length=255)
    start_date = models.DateField()
    end_date = models.DateField()
    start_time = models.CharField(max_length=16, default="08.00")
    end_time = models.CharField(max_length=16, default="17.00")
    place = models.CharField(max_length=180, blank=True, default="")
    event_type = models.CharField(max_length=16, default="b")
    approved = models.BooleanField(default=True)

    class Meta:
        db_table = "kmt_calendar_event"
        ordering = ["start_date", "start_time"]
