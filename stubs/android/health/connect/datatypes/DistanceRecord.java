package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public final class DistanceRecord extends IntervalRecord { private DistanceRecord(){} public Length getDistance(){return null;} public static final AggregationType<Length> DISTANCE_TOTAL=null; 
 public static final class Builder { public Builder(Metadata m, Instant s, Instant e, Length l){}  public DistanceRecord build(){return null;} } }
