// Every team and player here is invented for the demo.
// Batting order; the last six can bowl; index 4 keeps wicket.
export const TEAMS = [
  { name: 'Sahyadri Stags', short: 'SAH', players: ['Ishan Barve', 'Tejas Mhaske', 'Kunal Phadnis', 'Rohan Salvi', 'Aditya Gokhale', 'Nikhil Dabhol', 'Sameer Lokhande', 'Pranav Kelkar', 'Yash Borkar', 'Omkar Tawde', 'Vihaan Jagtap'] },
  { name: 'Konkan Krakens', short: 'KON', players: ['Devraj Naik', 'Arnav Kamat', 'Melwyn Dias', 'Rudra Prabhu', 'Gautam Shenvi', 'Anay Raikar', 'Tanish Gaonkar', 'Savio Pinto', 'Harsh Pednekar', 'Neel Bhandare', 'Joel Mascarenhas'] },
  { name: 'Malwa Mavericks', short: 'MAL', players: ['Raghav Chouhan', 'Dhruv Solanki', 'Ayaan Qureshi', 'Lakshya Rathore', 'Parth Vyas', 'Zaid Ansari', 'Manan Upadhyay', 'Karan Dhakad', 'Vivaan Trivedi', 'Imaad Sheikh', 'Siddhant Mandloi'] },
  { name: 'Nilgiri Nightjars', short: 'NIL', players: ['Karthik Selvan', 'Aravind Murugan', 'Naveen Ranganath', 'Vignesh Rajan', 'Ashwath Menon', 'Bala Thirumal', 'Dinesh Kumaran', 'Manoj Thampi', 'Harish Velu', 'Jeeva Anbu', 'Sanjay Pillai'] },
];
const PAIRS = [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]];
export const pairFor = (n) => PAIRS[n % PAIRS.length].map((i) => TEAMS[i]);
