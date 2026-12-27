package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public final class HydrationRecord extends IntervalRecord { private HydrationRecord(){} public static final AggregationType<Volume> VOLUME_TOTAL=null; public Volume getVolume(){return null;}
 public static final class Builder { public Builder(Metadata m, Instant s, Instant e, Volume v){}  public HydrationRecord build(){return null;} } }
