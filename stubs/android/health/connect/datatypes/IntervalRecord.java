package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public abstract class IntervalRecord extends Record { public Instant getStartTime(){return null;} public Instant getEndTime(){return null;} public ZoneOffset getEndZoneOffset(){return null;} }
