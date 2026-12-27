package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public final class FloorsClimbedRecord extends IntervalRecord { private FloorsClimbedRecord(){} public double getFloors(){return 0;} public static final AggregationType<Double> FLOORS_CLIMBED_TOTAL=null; 
 public static final class Builder { public Builder(Metadata m, Instant s, Instant e, double f){}  public FloorsClimbedRecord build(){return null;} } }
