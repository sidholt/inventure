// Approximate city-centre coordinates (about 0.01-0.05 deg) for offline place search and nearest-state lookup.
const RAW = `
AL|Birmingham|33.520|-86.803
AL|Montgomery|32.377|-86.300
AL|Mobile|30.695|-88.040
AL|Huntsville|34.730|-86.586
AK|Anchorage|61.218|-149.900
AK|Fairbanks|64.838|-147.716
AK|Juneau|58.302|-134.420
AZ|Phoenix|33.449|-112.074
AZ|Tucson|32.222|-110.975
AZ|Flagstaff|35.198|-111.651
AZ|Mesa|33.415|-111.831
AR|Little Rock|34.746|-92.290
AR|Fayetteville|36.062|-94.157
CA|Los Angeles|34.052|-118.244
CA|San Diego|32.716|-117.161
CA|San Francisco|37.775|-122.419
CA|Sacramento|38.582|-121.494
CA|San Jose|37.339|-121.895
CA|Fresno|36.738|-119.787
CA|Bakersfield|35.373|-119.019
CO|Denver|39.739|-104.990
CO|Colorado Springs|38.834|-104.821
CO|Boulder|40.015|-105.270
CT|Hartford|41.764|-72.685
CT|New Haven|41.308|-72.928
DE|Wilmington|39.739|-75.539
DE|Dover|39.158|-75.524
DC|Washington|38.907|-77.037
FL|Miami|25.762|-80.192
FL|Orlando|28.538|-81.379
FL|Tampa|27.951|-82.457
FL|Jacksonville|30.332|-81.656
FL|Tallahassee|30.438|-84.281
GA|Atlanta|33.749|-84.388
GA|Savannah|32.081|-81.091
GA|Augusta|33.474|-81.975
GA|Macon|32.841|-83.632
GA|Columbus|32.461|-84.988
HI|Honolulu|21.307|-157.858
HI|Hilo|19.707|-155.082
ID|Boise|43.615|-116.202
ID|Idaho Falls|43.467|-112.034
IL|Chicago|41.878|-87.630
IL|Springfield|39.781|-89.650
IL|Peoria|40.694|-89.589
IN|Indianapolis|39.768|-86.158
IN|Fort Wayne|41.079|-85.139
IA|Des Moines|41.586|-93.625
IA|Cedar Rapids|41.977|-91.666
KS|Wichita|37.687|-97.330
KS|Topeka|39.048|-95.678
KY|Louisville|38.253|-85.759
KY|Lexington|38.040|-84.504
LA|New Orleans|29.951|-90.072
LA|Baton Rouge|30.451|-91.187
LA|Shreveport|32.525|-93.750
ME|Portland|43.661|-70.255
ME|Augusta|44.311|-69.780
ME|Bangor|44.801|-68.778
MD|Baltimore|39.290|-76.612
MD|Annapolis|38.978|-76.492
MA|Boston|42.360|-71.058
MA|Worcester|42.263|-71.802
MA|Springfield|42.101|-72.590
MI|Detroit|42.331|-83.046
MI|Grand Rapids|42.963|-85.668
MI|Lansing|42.733|-84.555
MN|Minneapolis|44.978|-93.265
MN|Saint Paul|44.954|-93.090
MN|Duluth|46.787|-92.100
MS|Jackson|32.299|-90.185
MS|Gulfport|30.367|-89.093
MO|Kansas City|39.100|-94.579
MO|St. Louis|38.627|-90.199
MO|Springfield|37.209|-93.292
MO|Jefferson City|38.577|-92.174
MT|Billings|45.783|-108.500
MT|Missoula|46.872|-113.994
MT|Helena|46.593|-112.036
NE|Omaha|41.257|-95.934
NE|Lincoln|40.814|-96.703
NV|Las Vegas|36.170|-115.140
NV|Reno|39.530|-119.814
NV|Carson City|39.164|-119.767
NH|Manchester|42.996|-71.455
NH|Concord|43.208|-71.538
NJ|Newark|40.736|-74.172
NJ|Trenton|40.220|-74.760
NJ|Jersey City|40.728|-74.078
NM|Albuquerque|35.084|-106.651
NM|Santa Fe|35.687|-105.938
NM|Las Cruces|32.319|-106.763
NY|New York|40.713|-74.006
NY|Buffalo|42.886|-78.878
NY|Albany|42.653|-73.756
NY|Rochester|43.157|-77.609
NC|Charlotte|35.227|-80.843
NC|Raleigh|35.780|-78.639
NC|Asheville|35.595|-82.551
NC|Wilmington|34.226|-77.945
ND|Fargo|46.877|-96.790
ND|Bismarck|46.808|-100.784
OH|Columbus|39.961|-82.999
OH|Cleveland|41.499|-81.694
OH|Cincinnati|39.103|-84.512
OK|Oklahoma City|35.468|-97.516
OK|Tulsa|36.154|-95.993
OR|Portland|45.515|-122.679
OR|Eugene|44.052|-123.087
OR|Salem|44.943|-123.035
OR|Bend|44.058|-121.315
PA|Philadelphia|39.953|-75.165
PA|Pittsburgh|40.441|-79.996
PA|Harrisburg|40.274|-76.884
RI|Providence|41.824|-71.413
SC|Columbia|34.000|-81.035
SC|Charleston|32.777|-79.931
SC|Greenville|34.853|-82.394
SD|Sioux Falls|43.544|-96.731
SD|Rapid City|44.080|-103.231
SD|Pierre|44.368|-100.351
TN|Nashville|36.163|-86.782
TN|Memphis|35.149|-90.049
TN|Knoxville|35.961|-83.921
TN|Chattanooga|35.046|-85.310
TX|Houston|29.760|-95.370
TX|Dallas|32.777|-96.797
TX|Austin|30.267|-97.743
TX|San Antonio|29.424|-98.494
TX|El Paso|31.761|-106.485
TX|Fort Worth|32.755|-97.331
TX|Lubbock|33.578|-101.855
UT|Salt Lake City|40.760|-111.891
UT|Provo|40.234|-111.659
UT|St. George|37.104|-113.584
VT|Burlington|44.476|-73.212
VT|Montpelier|44.260|-72.575
VA|Richmond|37.541|-77.436
VA|Virginia Beach|36.853|-75.978
VA|Norfolk|36.851|-76.286
VA|Roanoke|37.271|-79.942
WA|Seattle|47.606|-122.332
WA|Spokane|47.659|-117.426
WA|Tacoma|47.253|-122.444
WA|Olympia|47.038|-122.900
WV|Charleston|38.350|-81.633
WV|Morgantown|39.630|-79.956
WI|Milwaukee|43.039|-87.907
WI|Madison|43.073|-89.401
WI|Green Bay|44.519|-88.019
WY|Cheyenne|41.140|-104.820
WY|Casper|42.867|-106.313
WY|Jackson|43.480|-110.762
`.trim().split('\n');

export const CITIES = RAW.map((l) => {
  const [state, name, lat, lon] = l.split('|');
  return { state, name, lat: +lat, lon: +lon };
});
