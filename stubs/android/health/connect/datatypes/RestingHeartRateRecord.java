package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public final class RestingHeartRateRecord extends InstantRecord { private RestingHeartRateRecord(){} public static final AggregationType<Long> BPM_AVG=null; public long getBeatsPerMinute(){return 0;}
 public static final class Builder { public Builder(Metadata m, Instant t, long b){} public RestingHeartRateRecord build(){return null;} } }
