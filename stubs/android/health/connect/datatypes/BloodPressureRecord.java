package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public final class BloodPressureRecord extends InstantRecord { private BloodPressureRecord(){}  public Pressure getSystolic(){return null;} public Pressure getDiastolic(){return null;}
 public static final class Builder { public Builder(Metadata m, Instant t, int loc, Pressure s, Pressure d, int pos){} public BloodPressureRecord build(){return null;} } }
