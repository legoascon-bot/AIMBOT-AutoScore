'use strict';
// A symmetric logistic classifier fitted to simulated dart silhouettes.
// Returns probability that end A is the tip. Used only as a prior.
const TIP_WEIGHTS=[0.19223395, 6.24116323];
function tipProbability(a,b){
 const width=Math.log((b.width+.5)/(a.width+.5)),density=Math.log((b.density+.5)/(a.density+.5));
 return 1/(1+Math.exp(-(TIP_WEIGHTS[0]*width+TIP_WEIGHTS[1]*density)));
}
