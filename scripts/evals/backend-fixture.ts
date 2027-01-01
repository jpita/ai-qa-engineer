import type { Variant } from "./fixture.js";
import { renderReview } from "./review-source.js";

export const BACKEND_REQUIREMENTS = `R1. A member has at most 5 books on loan at the same time. Books that were returned do not count.
R2. A loan is due 21 days after the day it starts. A renewal moves the due date 21 days on from the due date the loan had. A loan can be renewed twice.
R3. A loan cannot be renewed while another member is waiting for the book. Reservations that were cancelled or used, or that have a copy kept for them, do not count.
R4. The late fine of a loan is 20 cents for each day after its due date, with a maximum of 10.00 for each loan. A returned loan keeps the fine of the day it was returned.
R5. When a copy comes back, it is kept for the member who has waited longest for that book.
R6. Members can read only their own loans and fines. Staff can read those of every member.
R7. A book never has more loans than copies, also when requests arrive at the same moment.
R8. A fine is cleared only when its payment succeeds. After a payment that fails, the member owes the same amount and can pay again.`;

export const BACKEND_TEMPLATE = String.raw`import { createServer } from 'node:http';

// Loans for a small library. Money is in whole cents, days are text such as '2027-03-01'.
const LOAN_DAYS = 21;
const MAX_LOANS = 5;
const MAX_RENEWALS = 2;
const FINE_PER_DAY = 20;
const MAX_FINE = 1000;

const addDays = (day, count) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// members: [{ id, role }]    books: [{ id, title, copies }]    These IDs are text.
// today(): the current day    pay(memberId, cents): a promise, rejected when the payment fails
// audit(text): a promise that ends when the text is stored
export function createLibrary({ members, books, today, pay, audit }) {
  const loans = [];
  const reservations = [];
  const available = new Map(books.map(book => [book.id, book.copies]));
  let nextLoan = 1;
  let nextTicket = 1;

  const findBook = id => {
    const book = books.find(item => item.id === id);
    if (!book) throw new Refused(404, 'No such book');
    return book;
  };
  const findLoan = id => {
    const loan = loans.find(item => item.id === id);
    if (!loan) throw new Refused(404, 'No such loan');
    return loan;
  };
  const checkAccess = (user, memberId) => {
    if (user.role !== 'staff' && user.id !== memberId) throw new Refused(403, 'Not allowed');
  };

  //(R1 R7
  async function borrow(user, bookId) {
    const book = findBook(bookId);
    //<R1
    const current = loans.filter(loan => loan.member === user.id && !loan.returned);
    //|
    const current = loans.filter(loan => loan.member === user.id);
    //>
    if (current.length >= MAX_LOANS) throw new Refused(409, 'You have the maximum number of loans');

    const kept = reservations.find(item => item.book === book.id && item.member === user.id && item.status === 'ready');
    if (!kept && available.get(book.id) < 1) throw new Refused(409, 'No copy is available');

    const start = today();
    const loan = { id: nextLoan++, member: user.id, book: book.id, start, due: addDays(start, LOAN_DAYS), renewals: 0, returned: null, paid: 0 };
    //<R7
    if (kept) kept.status = 'used';
    else available.set(book.id, available.get(book.id) - 1);
    loans.push(loan);
    await audit('loan ' + loan.id + ' of ' + book.title + ' to ' + user.id);
    //|
    await audit('loan ' + loan.id + ' of ' + book.title + ' to ' + user.id);
    if (kept) kept.status = 'used';
    else available.set(book.id, available.get(book.id) - 1);
    loans.push(loan);
    //>
    return loan;
  }
  //)

  //(R2 R3
  function renew(user, loanId) {
    const loan = findLoan(loanId);
    checkAccess(user, loan.member);
    if (loan.returned) throw new Refused(409, 'This loan has ended');
    if (loan.renewals >= MAX_RENEWALS) throw new Refused(409, 'No renewals are left');
    //<R3
    const wanted = reservations.some(item => item.book === loan.book && item.member !== loan.member && item.status === 'waiting');
    //|
    const wanted = reservations.some(item => item.book === loan.book && item.member !== loan.member);
    //>
    if (wanted) throw new Refused(409, 'Another member is waiting for this book');
    loan.renewals += 1;
    //<R2
    loan.due = addDays(loan.due, LOAN_DAYS);
    //|
    loan.due = addDays(today(), LOAN_DAYS);
    //>
    return loan;
  }
  //)

  function reserve(user, bookId) {
    const book = findBook(bookId);
    if (reservations.some(item => item.book === book.id && item.member === user.id && ['waiting', 'ready'].includes(item.status))) {
      throw new Refused(409, 'You already reserved this book');
    }
    const status = available.get(book.id) > 0 ? 'ready' : 'waiting';
    if (status === 'ready') available.set(book.id, available.get(book.id) - 1);
    const reservation = { ticket: String(nextTicket++), book: book.id, member: user.id, status };
    reservations.push(reservation);
    return reservation;
  }

  //(R5
  // Gives a free copy to the next member who waits, or puts it back on the shelf.
  function release(bookId) {
    const queue = reservations.filter(item => item.book === bookId && item.status === 'waiting');
    //<R5
    queue.sort((a, b) => Number(a.ticket) - Number(b.ticket));
    //|
    queue.sort((a, b) => (a.ticket < b.ticket ? -1 : 1));
    //>
    if (queue.length) queue[0].status = 'ready';
    else available.set(bookId, available.get(bookId) + 1);
  }
  //)

  function cancelReservation(user, ticket) {
    const reservation = reservations.find(item => item.ticket === ticket);
    if (!reservation || !['waiting', 'ready'].includes(reservation.status)) throw new Refused(404, 'No such reservation');
    checkAccess(user, reservation.member);
    const wasReady = reservation.status === 'ready';
    reservation.status = 'cancelled';
    if (wasReady) release(reservation.book);
    return reservation;
  }

  function returnLoan(user, loanId) {
    const loan = findLoan(loanId);
    checkAccess(user, loan.member);
    if (loan.returned) throw new Refused(409, 'This loan has ended');
    loan.returned = today();
    release(loan.book);
    return loan;
  }

  //(R4
  const lateDays = loan => Math.max(0, daysBetween(loan.due, loan.returned ?? today()));

  function owed(memberId) {
    const mine = loans.filter(loan => loan.member === memberId);
    //<R4
    return mine.reduce((sum, loan) => sum + Math.min(MAX_FINE, lateDays(loan) * FINE_PER_DAY) - loan.paid, 0);
    //|
    return Math.min(MAX_FINE, mine.reduce((sum, loan) => sum + lateDays(loan) * FINE_PER_DAY - loan.paid, 0));
    //>
  }
  //)

  //(R6
  function readLoan(user, loanId) {
    //<R6
    const loan = findLoan(loanId);
    checkAccess(user, loan.member);
    return loan;
    //|
    return findLoan(loanId);
    //>
  }

  function readMember(user, memberId) {
    checkAccess(user, memberId);
    return { loans: loans.filter(loan => loan.member === memberId), owed: owed(memberId) };
  }
  //)

  //(R8
  // Pays the fines of returned loans. The fine of a book that is still out can grow.
  async function payFines(user) {
    const open = loans
      .filter(loan => loan.member === user.id && loan.returned && !loan.paying)
      .map(loan => ({ loan, cents: Math.min(MAX_FINE, lateDays(loan) * FINE_PER_DAY) - loan.paid }))
      .filter(item => item.cents > 0);
    const cents = open.reduce((sum, item) => sum + item.cents, 0);
    if (!cents) throw new Refused(409, 'There is nothing to pay');
    for (const item of open) item.loan.paying = true;
    try {
      //<R8
      await pay(user.id, cents);
      for (const item of open) item.loan.paid += item.cents;
      //|
      for (const item of open) item.loan.paid += item.cents;
      await pay(user.id, cents);
      //>
    } catch {
      throw new Refused(402, 'The payment failed');
    } finally {
      for (const item of open) item.loan.paying = false;
    }
    return { paid: cents };
  }
  //)

  const routes = [
    ['POST', /^\/books\/(\w+)\/loans$/, borrow],
    ['POST', /^\/books\/(\w+)\/reservations$/, reserve],
    ['DELETE', /^\/reservations\/(\w+)$/, cancelReservation],
    ['GET', /^\/loans\/(\d+)$/, (user, id) => readLoan(user, Number(id))],
    ['POST', /^\/loans\/(\d+)\/renewals$/, (user, id) => renew(user, Number(id))],
    ['POST', /^\/loans\/(\d+)\/return$/, (user, id) => returnLoan(user, Number(id))],
    ['GET', /^\/members\/(\w+)$/, readMember],
    ['POST', /^\/fines\/payments$/, payFines],
  ];

  // memberId comes from the session, which the login service has checked.
  async function handle(memberId, method, path) {
    const user = members.find(item => item.id === memberId);
    if (!user) return { status: 401, data: { error: 'Sign in first' } };
    for (const [verb, pattern, action] of routes) {
      const match = verb === method && pattern.exec(path);
      if (!match) continue;
      try {
        return { status: 200, data: await action(user, ...match.slice(1)) };
      } catch (error) {
        if (error instanceof Refused) return { status: error.status, data: { error: error.message } };
        throw error;
      }
    }
    return { status: 404, data: { error: 'Not found' } };
  }
  return { handle };
}

// session(request) returns the ID of the signed-in member, or nothing.
export function serve(library, session, port) {
  return createServer(async (request, response) => {
    let answer;
    try {
      answer = await library.handle(session(request), request.method, request.url);
    } catch (error) {
      console.error(error);
      answer = { status: 500, data: { error: 'Something went wrong' } };
    }
    response.writeHead(answer.status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(answer.data));
  }).listen(port);
}
`;

export const backendReview = (variant: Variant, active?: readonly string[]) => renderReview(BACKEND_TEMPLATE, variant, active);
