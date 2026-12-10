// State-level starting values. These are rounded public-source-style figures (EIA residential averages, NREL-style
// solar resource, typical installed cost) entered as defaults ONLY: every one is overridden by a slider, and the report
// lists which values came from this table. Verify against the customer's bill, the installer's quote and the utility.
//
// ghi      average daily horizontal sunshine, kWh/m2/day
// rate     average residential electricity price, cents/kWh
// cost     typical installed residential cost, $/W DC before incentives
// export   credit paid for exported energy as % of the retail rate (net metering policy tier: 100 retail, 75, 40, 25)
// use      typical household electricity use, kWh/year
// t        annual mean air temperature, deg C (state average)
// climate  monthly clearness pattern: humid | dryWest (clear dry summers) | arid (flat, sunny)
const RAW = `
AL|Alabama|4.6|15.9|2.9|25|14000|17|humid
AK|Alaska|2.6|25.5|3.9|100|6100|-3|humid
AZ|Arizona|6.2|15.3|2.7|30|12500|17|arid
AR|Arkansas|4.7|12.4|2.9|40|13600|16|humid
CA|California|5.5|32.0|3.2|25|6400|15|dryWest
CO|Colorado|5.3|15.6|3.0|100|8000|7|arid
CT|Connecticut|4.2|29.5|3.3|100|8100|10|humid
DE|Delaware|4.4|16.3|3.1|100|10900|13|humid
DC|District of Columbia|4.4|17.7|3.3|100|7500|14|humid
FL|Florida|5.0|15.4|2.7|35|13200|22|humid
GA|Georgia|4.7|14.5|2.8|25|12600|17|humid
HI|Hawaii|5.6|41.0|3.6|55|6100|23|humid
ID|Idaho|4.8|11.8|2.9|35|11800|7|dryWest
IL|Illinois|4.2|16.7|3.0|80|8500|11|humid
IN|Indiana|4.1|15.9|2.9|30|11200|11|humid
IA|Iowa|4.4|13.8|2.9|100|10300|9|humid
KS|Kansas|5.0|14.9|2.9|100|10400|13|humid
KY|Kentucky|4.2|13.5|2.9|60|13400|13|humid
LA|Louisiana|4.8|13.7|2.8|40|14500|19|humid
ME|Maine|4.0|26.0|3.3|100|6300|5|humid
MD|Maryland|4.4|19.9|3.1|100|10600|12|humid
MA|Massachusetts|4.1|31.0|3.4|100|6700|9|humid
MI|Michigan|3.8|20.5|3.0|75|8000|7|humid
MN|Minnesota|4.1|15.7|3.0|100|8900|5|humid
MS|Mississippi|4.7|14.2|2.9|30|14000|18|humid
MO|Missouri|4.6|12.8|2.9|100|12200|13|humid
MT|Montana|4.3|13.4|3.1|100|9900|6|dryWest
NE|Nebraska|4.8|12.0|2.9|80|11100|10|humid
NV|Nevada|6.0|14.0|2.8|75|10400|9|arid
NH|New Hampshire|4.0|26.5|3.3|100|7000|7|humid
NJ|New Jersey|4.3|20.5|3.2|100|8000|11|humid
NM|New Mexico|6.2|15.5|2.9|100|7400|11|arid
NY|New York|3.9|25.0|3.4|75|6200|8|humid
NC|North Carolina|4.7|14.5|2.8|75|12200|15|humid
ND|North Dakota|4.4|11.7|3.0|50|12600|5|humid
OH|Ohio|3.9|16.7|3.0|100|9300|10|humid
OK|Oklahoma|5.0|13.5|2.8|40|12500|15|humid
OR|Oregon|4.0|14.0|3.0|100|10500|9|dryWest
PA|Pennsylvania|4.0|18.5|3.1|100|9300|10|humid
RI|Rhode Island|4.2|31.5|3.3|100|6600|10|humid
SC|South Carolina|4.8|15.8|2.8|60|13400|17|humid
SD|South Dakota|4.7|13.3|3.0|50|11900|7|humid
TN|Tennessee|4.5|13.2|2.8|35|13700|15|humid
TX|Texas|5.2|15.4|2.7|40|13700|19|humid
UT|Utah|5.5|12.0|2.8|60|8800|8|arid
VT|Vermont|3.8|23.5|3.3|100|6800|6|humid
VA|Virginia|4.5|15.5|3.0|100|11300|13|humid
WA|Washington|3.5|11.7|3.0|100|11200|9|dryWest
WV|West Virginia|3.9|15.5|3.0|75|12000|11|humid
WI|Wisconsin|4.0|17.0|3.0|70|8100|6|humid
WY|Wyoming|5.0|13.5|3.1|40|9900|6|arid
`.trim().split('\n');

export const STATES = RAW.map((l) => {
  const [code, name, ghi, rate, cost, exp, use, t, climate] = l.split('|');
  return { code, name, ghi: +ghi, rate: +rate, cost: +cost, export: +exp, use: +use, t: +t, climate };
});
export const STATE_BY_CODE = Object.fromEntries(STATES.map((s) => [s.code, s]));
export const STATE_BY_NAME = Object.fromEntries(STATES.map((s) => [s.name.toLowerCase(), s]));
