package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public final class BodyTemperatureRecord extends InstantRecord { private BodyTemperatureRecord(){}  public Temperature getTemperature(){return null;}
 public static final class Builder { public Builder(Metadata m, Instant t, int loc, Temperature b){} public BodyTemperatureRecord build(){return null;} } }
