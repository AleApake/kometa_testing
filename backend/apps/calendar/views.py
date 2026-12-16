from datetime import datetime
from django.db.models import ProtectedError
from rest_framework import generics, permissions, serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsAdminRole
from apps.calendar.models import CalendarEvent, Facility, FacilityBooking
from apps.notifications.services import record_audit


def parse_time_to_min(val: str, default_min: int = 0) -> int:
    if not val:
        return default_min
    parts = str(val).strip().replace(".", ":").split(":")
    try:
        h = int(parts[0])
        m = int(parts[1]) if len(parts) > 1 else 0
        return h * 60 + m
    except ValueError:
        return default_min


def schedules_overlap(a_start_d, a_end_d, a_start_t: str, a_end_t: str, b_start_d, b_end_d, b_start_t: str, b_end_t: str) -> bool:
    if not a_start_d or not b_start_d:
        return False
    a_end = a_end_d or a_start_d
    b_end = b_end_d or b_start_d
    if a_end < b_start_d or b_end < a_start_d:
        return False
    a_s = parse_time_to_min(a_start_t, 8 * 60)
    a_e = parse_time_to_min(a_end_t, 17 * 60)
    b_s = parse_time_to_min(b_start_t, 8 * 60)
    b_e = parse_time_to_min(b_end_t, 17 * 60)
    return a_s < b_e and b_s < a_e


def find_facility_conflicts(
    facility_name: str,
    start_date,
    end_date=None,
    start_time: str = "08.00",
    end_time: str = "17.00",
    exclude_letter_id: int | None = None,
    exclude_letter_slug: str | None = None,
):
    if not facility_name or facility_name == "__other" or not start_date:
        return []
    fac = Facility.objects.filter(name__iexact=facility_name.strip()).first()
    if not fac:
        return []
    qs = FacilityBooking.objects.filter(
        facility=fac,
        status__in=["APPROVED", "PENDING"],
    ).select_related("facility", "letter", "org")
    if exclude_letter_id:
        qs = qs.exclude(letter_id=exclude_letter_id)
    if exclude_letter_slug:
        qs = qs.exclude(letter__slug=exclude_letter_slug)

    conflicts = []
    for bk in qs:
        if schedules_overlap(start_date, end_date, start_time, end_time, bk.start_date, bk.end_date, bk.start_time, bk.end_time):
            conflicts.append(bk)
    return conflicts


class FacilitySerializer(serializers.ModelSerializer):
    class Meta:
        model = Facility
        fields = ["id", "name", "code", "is_active"]


class FacilityBookingSerializer(serializers.ModelSerializer):
    facilityId = serializers.IntegerField(source="facility_id", read_only=True)
    facilityName = serializers.CharField(source="facility.name", read_only=True)
    letterSlug = serializers.CharField(source="letter.slug", read_only=True)
    letterNomor = serializers.CharField(source="letter.nomor", read_only=True, default=None)
    letterSubject = serializers.CharField(source="letter.subject", read_only=True)
    orgSlug = serializers.CharField(source="org.slug", read_only=True)
    orgName = serializers.CharField(source="org.name", read_only=True)
    startDate = serializers.DateField(source="start_date", read_only=True)
    endDate = serializers.DateField(source="end_date", read_only=True)
    startTime = serializers.CharField(source="start_time", read_only=True)
    endTime = serializers.CharField(source="end_time", read_only=True)

    class Meta:
        model = FacilityBooking
        fields = [
            "id",
            "facilityId",
            "facilityName",
            "letterSlug",
            "letterNomor",
            "letterSubject",
            "orgSlug",
            "orgName",
            "startDate",
            "endDate",
            "startTime",
            "endTime",
            "status",
        ]


class CalendarEventSerializer(serializers.ModelSerializer):
    date = serializers.DateField(source="start_date")
    endDate = serializers.DateField(source="end_date", required=False, allow_null=True)
    startTime = serializers.CharField(source="start_time")
    endTime = serializers.CharField(source="end_time")
    type = serializers.CharField(source="event_type")
    letterId = serializers.CharField(source="letter.slug", read_only=True, default=None)
    orgId = serializers.CharField(source="org.slug", read_only=True, default=None)

    class Meta:
        model = CalendarEvent
        fields = [
            "id",
            "title",
            "date",
            "endDate",
            "startTime",
            "endTime",
            "place",
            "type",
            "approved",
            "letterId",
            "orgId",
        ]


class FacilityListCreateView(generics.ListCreateAPIView):
    serializer_class = FacilitySerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAdminRole()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        include_inactive = self.request.query_params.get("all") == "true"
        qs = Facility.objects.order_by("id")
        if not include_inactive:
            qs = qs.filter(is_active=True)
        return qs

    def perform_create(self, serializer):
        fac = serializer.save()
        record_audit(self.request.user, None, "CREATE_FACILITY", "Facility", str(fac.id), {"name": fac.name}, self.request)


class FacilityDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = FacilitySerializer
    queryset = Facility.objects.all()

    def get_permissions(self):
        if self.request.method in ("PUT", "PATCH", "DELETE"):
            return [IsAdminRole()]
        return [permissions.IsAuthenticated()]

    def perform_update(self, serializer):
        fac = serializer.save()
        record_audit(self.request.user, None, "UPDATE_FACILITY", "Facility", str(fac.id), {"name": fac.name}, self.request)

    def destroy(self, request, *args, **kwargs):
        fac = self.get_object()
        if fac.bookings.exists():
            return Response(
                {"detail": "Fasilitas memiliki riwayat peminjaman. Nonaktifkan fasilitas sebagai gantinya."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            fid = fac.id
            fac.delete()
            record_audit(request.user, None, "DELETE_FACILITY", "Facility", str(fid), {}, request)
            return Response(status=status.HTTP_204_NO_CONTENT)
        except ProtectedError:
            return Response(
                {"detail": "Fasilitas masih direferensikan oleh peminjaman surat."},
                status=status.HTTP_400_BAD_REQUEST,
            )


class FacilityBookingListView(generics.ListAPIView):
    permission_classes = [permissions.IsAuthenticated]
    serializer_class = FacilityBookingSerializer
    pagination_class = None

    def get_queryset(self):
        qs = FacilityBooking.objects.select_related("facility", "letter", "org").order_by("start_date", "start_time")
        st = (self.request.query_params.get("status") or "").strip().upper()
        fac = (self.request.query_params.get("facility") or "").strip()
        if st:
            qs = qs.filter(status=st)
        if fac:
            qs = qs.filter(facility__name__iexact=fac)
        return qs


class FacilityConflictCheckView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        facility = (request.query_params.get("facility") or "").strip()
        start_raw = (request.query_params.get("start_date") or "").strip()
        end_raw = (request.query_params.get("end_date") or start_raw).strip()
        start_time = (request.query_params.get("start_time") or "08.00").strip()
        end_time = (request.query_params.get("end_time") or "17.00").strip()
        exclude_letter = (request.query_params.get("exclude_letter") or "").strip() or None
        try:
            start_d = datetime.strptime(start_raw[:10], "%Y-%m-%d").date() if start_raw else None
            end_d = datetime.strptime(end_raw[:10], "%Y-%m-%d").date() if end_raw else start_d
        except ValueError:
            return Response({"hasConflict": False, "conflicts": []})

        conflicts = find_facility_conflicts(
            facility,
            start_d,
            end_d,
            start_time,
            end_time,
            exclude_letter_slug=exclude_letter,
        )
        return Response(
            {
                "hasConflict": len(conflicts) > 0,
                "conflicts": FacilityBookingSerializer(conflicts, many=True).data,
            }
        )


class CalendarEventListView(generics.ListAPIView):
    permission_classes = [permissions.IsAuthenticated]
    serializer_class = CalendarEventSerializer
    queryset = CalendarEvent.objects.filter(approved=True).select_related("letter", "org").order_by("start_date")

