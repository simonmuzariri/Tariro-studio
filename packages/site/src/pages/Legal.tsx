import type { ReactNode } from 'react';
import { useTitle } from '../lib';
import { Link } from '../ui';

/**
 * The privacy policy and the terms. They say what the code does (packages/server: store.ts, online.ts,
 * agent.ts, live.ts, auth.ts): change them together, and move UPDATED when the meaning changes.
 */
const UPDATED = '25 December 2026';
const EMAIL = 'omorfotechlabs@gmail.com';
const Mail = () => <a href={`mailto:${EMAIL}`}>{EMAIL}</a>;

interface Section {
  id: string;
  title: string;
  body: ReactNode;
}

const PRIVACY: Section[] = [
  {
    id: 'short',
    title: 'The short version',
    body: (
      <ul>
        <li>We keep what an account needs to work: a username, a date of birth, and the projects and posts you save.</li>
        <li>Children under 13 are never asked for an email address or a real name.</li>
        <li>We show no adverts, use no tracking or analytics, and do not sell anyone’s data.</li>
        <li>Camera pictures and recordings used for AI stay on your device.</li>
        <li>The installed app works without an account, and then your projects stay on your device.</li>
        <li>You can ask us to show, correct or delete your data at any time.</li>
      </ul>
    ),
  },
  {
    id: 'who',
    title: 'Who we are',
    body: (
      <>
        <p>Tariro Studio is made by Omorfo Tech Labs in Zimbabwe. In this policy “we” means Omorfo Tech Labs. For anything about your data, write to <Mail />.</p>
        <p>This policy covers this website, Tariro Studio in the browser, the installed apps and Tariro Online when we run the server. A school can also run its own Tariro server. That school then holds the data on it and answers for it, so ask the school.</p>
      </>
    ),
  },
  {
    id: 'collect',
    title: 'What we collect',
    body: (
      <>
        <table>
          <tbody>
            <tr>
              <th>Your account</th>
              <td>Username, display name, whether you are a student, educator or school, and the date you joined. Your password is kept only in a scrambled form that we cannot read back.</td>
            </tr>
            <tr>
              <th>Date of birth</th>
              <td>For students and educators, to apply the age rules. Other people never see it. A teacher sees only that a student is under 13.</td>
            </tr>
            <tr>
              <th>Email</th>
              <td>Only if you add one or sign in with a service that shares it. For 13 and over.</td>
            </tr>
            <tr>
              <th>Google, Facebook or GitHub</th>
              <td>If you use one to sign in: its ID number for you and your email address, if it shares one. We never get your password for it, and we post nothing there.</td>
            </tr>
            <tr>
              <th>Projects</th>
              <td>The projects you save online, with up to 30 earlier versions of each.</td>
            </tr>
            <tr>
              <th>Classes and schools</th>
              <td>The classes you are in, the school you belong to, and what you share to a class.</td>
            </tr>
            <tr>
              <th>Forum and parts library</th>
              <td>What you post, the parts you submit, and any reports you send us.</td>
            </tr>
            <tr>
              <th>The code agent</th>
              <td>Your questions and its answers.</td>
            </tr>
            <tr>
              <th>Safety records</th>
              <td>What moderators and teachers did, such as hiding a post or suspending an account.</td>
            </tr>
          </tbody>
        </table>
        <p>To stop people guessing passwords, the server counts failed sign-ins by internet address for a short time. It does not save those addresses to your account.</p>
      </>
    ),
  },
  {
    id: 'use',
    title: 'What we use it for',
    body: (
      <>
        <p>We use your data to:</p>
        <ul>
          <li>sign you in and keep your projects;</li>
          <li>run classes, live lessons, the forum and the parts library;</li>
          <li>answer your questions to the code agent;</li>
          <li>keep people safe, and look into reports;</li>
          <li>apply the age rules and follow the law.</li>
        </ul>
        <p>We rely on your agreement when you sign up, on needing the data to give you the service you asked for, and on our duty to keep learners safe.</p>
      </>
    ),
  },
  {
    id: 'children',
    title: 'Children',
    body: (
      <>
        <p>Many people who use Tariro Studio are children, so accounts under 13 work differently:</p>
        <ul>
          <li>A child signs up with a made-up username and a class code from their teacher. We do not ask for an email address, and children cannot sign in with Google, Facebook or GitHub.</li>
          <li>Children can read the forum but cannot write in it.</li>
          <li>A teacher can make class seats instead. These are logins with no email and no date of birth, and they follow the same rules.</li>
          <li>Students’ cameras and microphones are not used in live lessons.</li>
        </ul>
        <p>
          <b>Teachers and schools</b> must have permission from a parent or guardian before they give a child under 13 a class code or a seat. <b>If you are 13 to 17</b>, ask a parent or guardian before you sign up.
        </p>
        <p>
          <b>Parents and guardians</b> can ask us, or the child’s teacher, to see, correct or delete a child’s data, or to stop using it. Write to <Mail />. We may first check with the teacher that you are the child’s parent or guardian.
        </p>
      </>
    ),
  },
  {
    id: 'see',
    title: 'Who can see it',
    body: (
      <table>
        <tbody>
          <tr>
            <th>Your teachers</th>
            <td>The projects you save online and their earlier versions, even those you have not shared. Also your class activity, your forum posts and your questions to the code agent.</td>
          </tr>
          <tr>
            <th>Your class</th>
            <td>Your name on Tariro and the projects you share to the class.</td>
          </tr>
          <tr>
            <th>Your school</th>
            <td>For educators who join a school: your name and the names of your classes.</td>
          </tr>
          <tr>
            <th>Anyone</th>
            <td>What you write in the open parts of the forum, projects attached to it, and parts we publish in the parts library, with your username.</td>
          </tr>
          <tr>
            <th>Our team</th>
            <td>What is needed to run the service, help you and look into reports.</td>
          </tr>
        </tbody>
      </table>
    ),
  },
  {
    id: 'share',
    title: 'Other companies',
    body: (
      <>
        <p>We share data with another company only for these jobs:</p>
        <ul>
          <li>
            <b>The code agent</b> uses Claude, made by Anthropic. Your question, the project you have open and the last few messages go to Anthropic to get an answer. Your name, age and class are not sent, so do not type personal details into a question. Teachers can turn the agent off for their class.
          </li>
          <li>
            <b>Google, Facebook or GitHub</b> know that you signed in to Tariro, if you choose to sign in with them. Their own privacy policies cover what they do with that.
          </li>
          <li>
            <b>Hosting and email services</b> store the data and deliver password emails for us.
          </li>
        </ul>
        <p>Some of these companies are outside Zimbabwe, so your data may be handled in other countries. We also give data to the authorities when the law requires it.</p>
        <p>The installed app can download board tools and libraries from the people who make them. Those sites see your internet address, as any website does.</p>
      </>
    ),
  },
  {
    id: 'camera',
    title: 'Camera, microphone and live lessons',
    body: (
      <>
        <p>Tariro Studio asks before it first switches the camera on, and shows when it is on. Pictures, sounds and gestures you use to teach an AI model stay on your device.</p>
        <p>In a live lesson, the teacher’s camera, screen and voice go straight from the teacher’s device to each student’s. Our server does not record them. Because the devices connect directly, they can see each other’s internet address.</p>
      </>
    ),
  },
  {
    id: 'cookies',
    title: 'Cookies and storage on your device',
    body: (
      <>
        <p>We use one cookie, <code>tariro_session</code>. It lets a signed-in browser open Tariro Studio, lasts 30 days and is removed when you sign out. It does not follow you to other websites.</p>
        <p>Your browser or app also keeps your sign-in, your settings, your shopping cart and unsaved work on your device. Clearing the site’s data in your browser removes them.</p>
      </>
    ),
  },
  {
    id: 'keep',
    title: 'How long we keep it',
    body: (
      <table>
        <tbody>
          <tr>
            <th>Account, classes and posts</th>
            <td>Until your account is deleted.</td>
          </tr>
          <tr>
            <th>Projects</th>
            <td>Until you delete them. Deleting a project removes its contents and every version. Its name stays in our records until your account is deleted.</td>
          </tr>
          <tr>
            <th>Code agent questions</th>
            <td>About 30 days, so a teacher can see them.</td>
          </tr>
          <tr>
            <th>Sign-ins</th>
            <td>They stop working after 30 days, or when you sign out.</td>
          </tr>
          <tr>
            <th>Password reset links</th>
            <td>They work once, for an hour.</td>
          </tr>
          <tr>
            <th>Safety records</th>
            <td>As long as we need them to keep people safe or to follow the law.</td>
          </tr>
        </tbody>
      </table>
    ),
  },
  {
    id: 'delete',
    title: 'See, correct or delete your data',
    body: (
      <>
        <p>You can ask us to show you your data, give you a copy, correct it, delete it, or stop using it. You can also take back your agreement at any time.</p>
        <p>To delete your account yourself:</p>
        <ol>
          <li>
            Sign in on the <Link to="/account">account page</Link> and choose <b>Delete my account</b>. In Tariro Studio, it is under My projects in Tariro Online.
          </li>
          <li>Read what will go, and type your password.</li>
        </ol>
        <p>The account goes at once, with its projects, posts, parts and sign-in details. Replies other people wrote to you stay, without your name. If you teach, a class passes to its co-teacher. Without one, the class closes, and its class seats go with it.</p>
        <p>
          <b>Under 13, or using a class seat?</b> Ask your teacher, who can delete the account from the class page. A parent or guardian can write to us instead.
        </p>
        <p>
          <b>Cannot sign in?</b> Write to <Mail /> with the subject “Delete my account” and your username, from the email address on the account if it has one. Do not send your password.
        </p>
        <p>When you write to us, we check that the account is yours, then delete it within 30 days. We keep only what the law or someone’s safety requires, such as a note that a moderator hid a post. Deleting cannot be undone, so save copies of your projects first.</p>
        <p>
          If you signed in with Google, Facebook or GitHub, you can also remove Tariro Studio in that service’s own settings. That stops the sign-in, but it does not delete your Tariro account, so delete that here first.
        </p>
      </>
    ),
  },
  {
    id: 'safe',
    title: 'How we protect it',
    body: (
      <>
        <p>Passwords and sign-ins are stored in a scrambled form. Only signed-in people can open Tariro Studio online, and teachers can open only their own students’ work. No system is perfectly safe. If your data is ever exposed, we will tell the regulator and the people affected as the law requires.</p>
        <p>If you find a security problem, please tell us at <Mail /> before you tell anyone else.</p>
      </>
    ),
  },
  {
    id: 'law',
    title: 'The law and complaints',
    body: (
      <p>
        We follow Zimbabwe’s Cyber and Data Protection Act [Chapter 12:07]. If you are unhappy with how we handle your data, write to us first and we will try to put it right. You can also complain to the regulator, the Postal and Telecommunications Regulatory Authority of Zimbabwe (<a href="https://www.potraz.gov.zw/">POTRAZ</a>).
      </p>
    ),
  },
  {
    id: 'changes',
    title: 'Changes to this policy',
    body: <p>When we change this policy we change the date at the top. If a change matters to you, we will also say so on this website or in Tariro Studio before it starts.</p>,
  },
];

const TERMS: Section[] = [
  {
    id: 'agree',
    title: 'What these terms are',
    body: (
      <>
        <p>These terms are the agreement between you and Omorfo Tech Labs, in Zimbabwe, for using this website, Tariro Studio and Tariro Online. By making an account or using them, you agree to these terms. If you do not agree, please do not use them.</p>
        <p>
          Our <Link to="/privacy">privacy policy</Link> says what we do with your data. A school that runs its own Tariro server may add its own rules for its students.
        </p>
      </>
    ),
  },
  {
    id: 'who',
    title: 'Who can use Tariro',
    body: (
      <ul>
        <li>
          <b>Under 13:</b> only through a teacher’s class, with a parent’s or guardian’s permission.
        </li>
        <li>
          <b>13 to 17:</b> with a parent’s or guardian’s permission. They agree to these terms for you.
        </li>
        <li>
          <b>Educators</b> must be 18 or over.
        </li>
        <li>
          <b>Schools</b> can run classes with their educators once we have approved the school. The person who signs up must be allowed to act for it.
        </li>
      </ul>
    ),
  },
  {
    id: 'account',
    title: 'Your account',
    body: (
      <ul>
        <li>Give your true date of birth. It decides which safety rules apply to you.</li>
        <li>Choose a username that is not your real name and does not pretend to be someone else.</li>
        <li>Keep your password to yourself. If you think someone else has used your account, tell us or your teacher straight away.</li>
        <li>One person uses one account. Class seats belong to the student the teacher gave them to.</li>
      </ul>
    ),
  },
  {
    id: 'behave',
    title: 'How to behave',
    body: (
      <>
        <p>In classes, live lessons, the forum and shared projects, do not:</p>
        <ul>
          <li>bully, threaten, or be hateful or sexual towards anyone;</li>
          <li>share your own or anyone else’s address, phone number, school or other private details;</li>
          <li>post work that is not yours without permission;</li>
          <li>make or share anything meant to harm people, animals, property or computers;</li>
          <li>try to break into accounts, get round the age or class rules, or overload the service;</li>
          <li>use Tariro to advertise or send spam.</li>
        </ul>
        <p>If you see something wrong, use Report in the forum or tell your teacher. If someone is in danger, contact the police or an adult you trust first.</p>
      </>
    ),
  },
  {
    id: 'teachers',
    title: 'Teachers and schools',
    body: (
      <>
        <p>If you run classes, you agree to:</p>
        <ul>
          <li>get permission from a parent or guardian before a child under 13 joins with your code or uses a seat;</li>
          <li>give class codes and seat logins only to your own students;</li>
          <li>use students’ work and questions only for teaching and keeping them safe;</li>
          <li>watch over your class, and remove anything that breaks these terms;</li>
          <li>pass on to us any request about a child’s data that you cannot deal with yourself.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'yours',
    title: 'Your work belongs to you',
    body: (
      <>
        <p>The projects, programs, parts and posts you make are yours. You let us store, copy and show them only so that Tariro can do what you ask, such as opening your project on another computer or showing it to your class.</p>
        <p>When you share a project with a class or in the forum, the people there can copy it and build on it. When you submit a part to the parts library, you let anyone use it in their projects. Deleting your work does not remove copies other people have already made.</p>
      </>
    ),
  },
  {
    id: 'ours',
    title: 'Our work belongs to us',
    body: (
      <>
        <p>Tariro Studio, the Tariro name, logo and character, the lessons and the artwork belong to Omorfo Tech Labs. You may use Tariro Studio to learn, teach and make your own projects. You may not copy, sell, change or hand out the software itself without our written agreement.</p>
        <p>Tariro Studio includes open-source software made by others. Each piece keeps its own licence, and nothing here takes away the rights that licence gives you.</p>
        <p>
          The symbol and footprint libraries in the PCB Designer are the <a href="https://gitlab.com/kicad/libraries">KiCad libraries</a>, made by the KiCad community and shared under the <a href="https://creativecommons.org/licenses/by-sa/4.0/">Creative Commons BY-SA 4.0 licence</a>, with an <a href="https://www.kicad.org/libraries/license/">exception for designs made with them</a>. We change only how a part is packed for the browser, not the part itself. The boards you design with them are yours, and you do not have to credit anyone. The libraries come without a warranty, so check a part against its datasheet.
        </p>
      </>
    ),
  },
  {
    id: 'agent',
    title: 'The code agent',
    body: <p>The code agent is a computer program and it can be wrong. Read what it suggests and try it in the simulator before you use it on a real board. It changes nothing in your project until you press Apply. Do not give it personal details.</p>,
  },
  {
    id: 'hardware',
    title: 'Building things safely',
    body: (
      <>
        <p>The simulator helps you check an idea, but a real circuit can behave differently.</p>
        <ul>
          <li>Children should build with an adult nearby.</li>
          <li>Never connect a project to mains electricity.</li>
          <li>Unplug the power before you change the wiring. Stop if a part gets hot, smells or swells, and take care with batteries.</li>
          <li>Keep fingers, hair and faces away from moving motors and propellers.</li>
          <li>Follow the local rules before you fly a drone, and never fly near people.</li>
          <li>Do not use Tariro where a mistake could hurt someone, such as in medical or safety equipment.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'shop',
    title: 'Kits and the shop',
    body: <p>Kits cannot be ordered on this website yet. The shop shows what is planned, and prices and contents can change. Putting a kit in the cart is not an order. We will add terms for payment, delivery and returns before ordering opens.</p>,
  },
  {
    id: 'service',
    title: 'Changes and breaks in the service',
    body: <p>We are still building Tariro, so features may change, stop working for a while or be removed. Keep your own copies of projects that matter to you: you can save any project as a file. If we ever close Tariro Online, we will do our best to give you time to save your work first.</p>,
  },
  {
    id: 'stop',
    title: 'Ending an account',
    body: (
      <>
        <p>
          You can stop at any time, and <Link to="/privacy#delete">delete your account</Link>.
        </p>
        <p>We, or your teacher if you are under 13 or use a class seat, can hide content or suspend an account that breaks these terms or puts someone at risk. If you think we got it wrong, write to us and a person will look at it again.</p>
      </>
    ),
  },
  {
    id: 'responsible',
    title: 'What we are responsible for',
    body: (
      <>
        <p>We work to keep Tariro safe and reliable, but we cannot promise that it will always work or be free of mistakes. As far as the law allows, we are not responsible for lost projects, damaged parts or other losses that we could not reasonably have prevented, or that come from using Tariro against these terms.</p>
        <p>Nothing here limits responsibility that the law does not let us limit, or takes away your rights as a consumer.</p>
      </>
    ),
  },
  {
    id: 'law',
    title: 'The law',
    body: <p>The law of Zimbabwe applies to these terms, and its courts decide any dispute we cannot settle by talking. If you live elsewhere, you keep any protection your own country’s law gives you.</p>,
  },
  {
    id: 'changes',
    title: 'Changes and contact',
    body: (
      <p>
        When we change these terms we change the date at the top. If a change matters to you, we will say so on this website or in Tariro Studio before it starts. Questions? Write to <Mail />.
      </p>
    ),
  },
];

const PAGES = {
  privacy: { title: 'Privacy policy', lead: 'What Tariro keeps about you, who can see it, and how to have it deleted.', sections: PRIVACY },
  terms: { title: 'Terms and conditions', lead: 'The rules for using Tariro Studio, and what you can expect from us.', sections: TERMS },
} as const;

export function Legal({ page }: { page: keyof typeof PAGES }) {
  const { title, lead, sections } = PAGES[page];
  useTitle(title);
  return (
    <div className="wrap docs">
      <nav aria-label={title}>
        {sections.map((s) => (
          <a key={s.id} href={`#${s.id}`}>
            {s.title}
          </a>
        ))}
      </nav>
      <article className="doc legal" data-testid={`legal-${page}`}>
        <h1>{title}</h1>
        <p className="lead">{lead}</p>
        <p className="updated">Last updated {UPDATED}</p>
        {sections.map((s) => (
          <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`}>
            <h2 id={`${s.id}-title`}>{s.title}</h2>
            {s.body}
          </section>
        ))}
      </article>
    </div>
  );
}
