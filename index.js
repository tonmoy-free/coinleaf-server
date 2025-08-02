const express = require('express');
const cors = require('cors');



//firebase-key
const admin = require("firebase-admin");

//vercel
// const decoded = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf-8');
// const serviceAccount = JSON.parse(decoded);

// LocalHost firebase
const serviceAccount = require("./firebase-admin-service-key.json");


const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const app = express();
require('dotenv').config();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
const stripe = require('stripe')(process.env.PAYMENT_GATEWAY_KEY);



const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@metleaf.k43zbyg.mongodb.net/?retryWrites=true&w=majority&appName=MetLeaf`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

//firebase-key-lastPart
admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});


// JWT token verify using firebase
const verifyFireBaseToken = async (req, res, next) => {
    const authHeader = req.headers?.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).send({ message: 'unauthorized access' })
    }

    const token = authHeader.split(' ')[1];
    try {
        const decoded = await admin.auth().verifyIdToken(token); //firebase Documentation
        //console.log('decode token', decode)
        req.decoded = decoded;
        next();
    }
    catch (error) {
        return res.status(400).send({ message: 'Invalid token.' });
    }
}

async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)
        // await client.connect();

        // const usersCollection = client.db('coinleaf').collection('users');
        const db = client.db('coinleaf');
        const usersCollection = db.collection('users')
        const tasksCollection = db.collection('tasks');
        const paymentsCollection = db.collection('payments');
        const submissionsCollection = db.collection('submissions');
        const withdrawalsCollection = db.collection('withdrawals');
        const notificationCollection = db.collection('notification');


        // notification function
        async function createNotification({ message, toEmail, actionRoute }) {
            const notification = {
                message,
                toEmail,
                actionRoute,
                time: new Date()
            };
            await notificationCollection.insertOne(notification);
        }

        //verify Admin
        const verifyAdmin = async (req, res, next) => {
            const email = req.decoded.email;
            const query = { email }
            const user = await usersCollection.findOne(query);
            console.log(user)
            if (!user || user.role !== 'admin') {
                return res.status(403).send({ message: 'forbidden access' })
            }
            next();
        }

        //verify buyer
        const verifyBuyer = async (req, res, next) => {
            const email = req.decoded.email;
            const query = { email }
            const user = await usersCollection.findOne(query);
            console.log(user)
            if (!user || user.role !== 'buyer') {
                return res.status(403).send({ message: 'forbidden access' })
            }
            next();
        }

        //verify worker
        const verifyWorker = async (req, res, next) => {
            const email = req.decoded.email;
            const query = { email }
            const user = await usersCollection.findOne(query);
            console.log(user)
            if (!user || user.role !== 'worker') {
                return res.status(403).send({ message: 'forbidden access' })
            }
            next();
        }

        // stripe.js
        app.post('/create-payment-intent', verifyFireBaseToken, async (req, res) => {
            const { coinAmount, price, email } = req.body;

            try {
                const paymentIntent = await stripe.paymentIntents.create({
                    amount: price * 100, // $1 -> 100 cents
                    currency: 'usd',
                    metadata: {
                        email,
                        coinAmount: coinAmount.toString()
                    },
                });

                res.send({
                    clientSecret: paymentIntent.client_secret
                });

            } catch (err) {
                console.error('Stripe error:', err.message);
                res.status(500).send({ error: err.message });
            }
        });

        //Save Payment and Update Coin After Success
        app.post('/payments', verifyFireBaseToken, verifyBuyer, async (req, res) => {
            const { email, coinAmount, price, transactionId } = req.body;

            // 1. Save payment
            const paymentInfo = {
                email,
                coinAmount,
                price,
                transactionId,
                date: new Date()
            };

            await paymentsCollection.insertOne(paymentInfo);

            // 2. Update user coin balance
            await usersCollection.updateOne(
                { email },
                { $inc: { coins: coinAmount } }
            );

            res.send({ success: true });
        });

        //Get Payment History Route
        app.get('/payments/:email', verifyFireBaseToken, verifyBuyer, async (req, res) => {
            const email = req.params.email;
            const payments = await paymentsCollection.find({ email }).sort({ date: -1 }).toArray();
            res.send(payments);
        });



        // GET: /top-workers
        app.get('/top-workers', async (req, res) => {
            try {
                const topWorkers = await usersCollection
                    .find({ role: 'worker' }) // Only workers
                    .sort({ coins: -1 })      // Sort by coins descending
                    .limit(6)                 // Top 6 only
                    .project({ name: 1, email: 1, photoUrl: 1, coins: 1 }) // Fields to return
                    .toArray();

                res.send(topWorkers);
            } catch (error) {
                console.error("Failed to fetch top workers:", error);
                res.status(500).send({ message: 'Internal server error' });
            }
        });




        //get all users
        app.get('/users', async (req, res) => {
            const result = await usersCollection.find().toArray();
            res.send(result);
        })

        // PATCH update user role
        app.patch('/users/:id', async (req, res) => {
            const { id } = req.params;
            const { role } = req.body;
            const result = await usersCollection.updateOne(
                { _id: new ObjectId(id) },
                { $set: { role } }
            );
            res.send(result);
        });

        // DELETE user
        app.delete('/users/:id', verifyFireBaseToken, verifyAdmin, async (req, res) => {
            const { id } = req.params;
            const result = await usersCollection.deleteOne({ _id: new ObjectId(id) });
            res.send(result);
        });

        //get params email user only
        app.get('/users/:email', async (req, res) => {
            const email = req.params.email;
            console.log(email)
            const result = await usersCollection.find({ email }).toArray();
            res.send(result);
        })



        // GET: Get user role by email
        app.get('/users/:email/role', async (req, res) => {
            try {
                const email = req.params.email;

                if (!email) {
                    return res.status(400).send({ message: 'Email is required' });
                }

                const user = await usersCollection.findOne({ email });

                if (!user) {
                    return res.status(404).send({ message: 'User not found' });
                }

                res.send({ role: user.role || 'user' });
            } catch (error) {
                console.error('Error getting user role:', error);
                res.status(500).send({ message: 'Failed to get role' });
            }
        });

        app.put('/users/:email', async (req, res) => {
            const email = req.params.email;
            const { name, photoUrl, lastSignInTime } = req.body;

            const filter = { email: email };
            const updateDoc = {
                $set: {
                    name: name,
                    photoUrl: photoUrl,
                    lastSignInTime: lastSignInTime,
                },
            };

            const result = await usersCollection.updateOne(filter, updateDoc);

            res.send(result);
        });



        // POST /users/register
        app.post('/users', async (req, res) => {
            const { email } = req.body;
            const existingUser = await usersCollection.findOne({ email });
            if (existingUser) {
                return res.status(400).send({ message: 'User already exists' });
            }

            const result = await usersCollection.insertOne(req.body);
            res.send(result);
        });

        // POST /users/google
        app.post('/users/google', async (req, res) => {
            const { email } = req.body;

            try {
                const existingUser = await usersCollection.findOne({ email });

                if (existingUser) {
                    //email exists, just send OK
                    return res.status(200).send({ message: "User already exists" });
                }

                //email Not found: insert into DB
                const result = await usersCollection.insertOne(req.body);
                return res.status(201).send({ message: "New user created", insertedId: result.insertedId });

            } catch (error) {
                console.error("Error in /users/google:", error);
                return res.status(500).send({ message: "Server error" });
            }
        });

        // Save task
        app.post('/tasks', verifyFireBaseToken,verifyBuyer, async (req, res) => {
            const task = req.body;
            const result = await tasksCollection.insertOne(task);
            res.send(result);
        });

        // Deduct coin from user
        app.patch('/users/coin-deduct/:email', verifyFireBaseToken, async (req, res) => {
            const email = req.params.email;
            const { coins } = req.body;
            const result = await usersCollection.updateOne(
                { email },
                { $inc: { coins: -coins } }
            );
            res.send(result);
        });

        // Refund coin for buyer
        app.patch('/users/coin/refund/:email', verifyFireBaseToken, async (req, res) => {
            const email = req.params.email;
            const { coin } = req.body;
            const result = await usersCollection.updateOne(
                { email },
                { $inc: { coins: coin } }
            );
            res.send(result);
        });

        // get tasks detail by buyer_email
        app.get('/tasks/buyer/:email', verifyFireBaseToken, verifyBuyer, async (req, res) => {
            const email = req.params.email;
            const result = await tasksCollection.find({
                buyer_email: email
            }).sort({ completion_date: -1 }).toArray();
            res.send(result);
        });

        // task delete
        app.delete('/tasks/:id', verifyFireBaseToken, async (req, res) => {
            const id = req.params.id;
            const filter = { _id: new ObjectId(id) };
            const result = await tasksCollection.deleteOne(filter);
            res.send(result);
        });

        // task Update Modal
        app.patch('/tasks/:id',verifyFireBaseToken, async (req, res) => {
            const id = req.params.id;

            const filter = { _id: new ObjectId(id) };
            const updatedFields = req.body;

            const result = await tasksCollection.updateOne(
                filter,
                { $set: updatedFields }
            );

            res.send(result);
        });

        //Get All Available Tasks for Worker (required_workers > 0)
        app.get('/tasks/available', verifyFireBaseToken, async (req, res) => {
            const tasks = await tasksCollection.find({ required_workers: { $gt: 0 } }).toArray();
            res.send(tasks);
        });

        // Get All available tasks for Home Page (required_workers > 0)
        app.get('/all-tasks/available', async (req, res) => {
            try {
                const availableTasks = await tasksCollection
                    .find({ required_workers: { $gt: 0 } })
                    .sort({ createdAt: -1 }) // newest first
                    .toArray();
                res.send(availableTasks);
            } catch (err) {
                res.status(500).send({ error: 'Failed to fetch tasks' });
            }
        });

        //For Details Task Details by ID
        app.get('/tasks/:id', verifyFireBaseToken, async (req, res) => {
            const { id } = req.params;
            const task = await tasksCollection.findOne({ _id: new ObjectId(id) });
            res.send(task);
        });


        //Submit a Task by Worker
        app.post('/submissions', verifyFireBaseToken, async (req, res) => {
            const submission = req.body;

            // Insert into submissions collection
            const result = await submissionsCollection.insertOne(submission);

            // Decrease required_workers by 1
            await tasksCollection.updateOne(
                { _id: new ObjectId(submission.task_id) },
                { $inc: { required_workers: -1 } }
            );

            await createNotification({
                message: `${submission.worker_name} has submitted work for "${submission.task_title}"`,
                toEmail: submission.buyer_email,
                actionRoute: "/dashboard/buyer-home"
            });

            res.send(result);
        });

        //Worker submissions get by email for my submission page
        // app.get('/submissions/worker/:email', verifyFireBaseToken, verifyWorker, async (req, res) => {
        //     const email = req.params.email;
        //     const submissions = await submissionsCollection.find({ worker_email: email }).toArray();
        //     res.send(submissions);
        // });


        //Worker submissions get by email for my submission page With pagination
        app.get('/submissions/worker/:email', verifyFireBaseToken, verifyWorker, async (req, res) => {
            const email = req.params.email;

            const page = parseInt(req.query.page) || 1;
            const limit = parseInt(req.query.limit) || 15;

            const skip = (page - 1) * limit;

            const total = await submissionsCollection.countDocuments({ worker_email: email });

            const submissions = await submissionsCollection
                .find({ worker_email: email })
                .skip(skip)
                .limit(limit)
                .toArray();

            res.send({
                total,
                page,
                limit,
                submissions
            });
        });


        //withdrawal post route
        app.post('/withdrawals', verifyFireBaseToken, async (req, res) => {
            const data = req.body;

            try {
                // Save withdrawal request
                const result = await withdrawalsCollection.insertOne(data);

                // Deduct user's coins and store requested amount in separate field
                await usersCollection.updateOne(
                    { email: data.worker_email },
                    {
                        $inc: { coins: -data.withdrawal_coin },
                        $set: { requested_withdrawal_coins: data.withdrawal_coin }
                    }
                );

                res.send({ success: true, result });
            } catch (error) {
                console.error('Error in /withdrawals:', error);
                res.status(500).send({ success: false, message: 'Internal Server Error' });
            }
        });


        //get withdrawal history for user
        app.get('/withdrawals/:email', verifyFireBaseToken, verifyWorker, async (req, res) => {
            const email = req.params.email;
            const data = await withdrawalsCollection.find({ worker_email: email }).toArray();
            res.send(data);
        });

        // Get Admin Stats API
        app.get('/admin/stats', verifyFireBaseToken, verifyAdmin, async (req, res) => {
            try {
                const totalWorkers = await usersCollection.countDocuments({ role: 'worker' });
                const totalBuyers = await usersCollection.countDocuments({ role: 'buyer' });

                const users = await usersCollection.find().toArray();
                const totalCoins = users.reduce((acc, user) => acc + (user.coins || 0), 0);

                const payments = await paymentsCollection.find().toArray();
                const totalPayments = payments.reduce((sum, p) => sum + (p.price || 0), 0);

                res.send({
                    totalWorkers,
                    totalBuyers,
                    totalCoins,
                    totalPayments,
                });
            } catch (error) {
                console.error('Error fetching admin stats:', error);
                res.status(500).send({ message: 'Internal server error' });
            }
        });


        // Get all submissions by a specific worker
        app.get('/worker/home/:email', verifyFireBaseToken, verifyWorker, async (req, res) => {
            const email = req.params.email;
            const submissions = await submissionsCollection.find({ worker_email: email }).toArray();
            res.send(submissions);
        });


        //Get All Pending Withdraw Requests
        app.get('/withdrawals-pending', verifyFireBaseToken, verifyAdmin, async (req, res) => {
            try {
                const pendingWithdrawals = await withdrawalsCollection
                    .find({ status: { $regex: /pending/i } })  // No ^$ boundary
                    .toArray();
                res.send(pendingWithdrawals);
                console.log(pendingWithdrawals)
            } catch (error) {
                console.error('Error fetching withdrawals:', error);
                res.status(500).send({ message: 'Internal server error' });
            }
        });




        //Approve a Withdraw Request
        app.patch('/withdrawals/approve/:id', verifyFireBaseToken, async (req, res) => {
            const id = req.params.id;

            try {
                const withdrawal = await withdrawalsCollection.findOne({ _id: new ObjectId(id) });
                if (!withdrawal) {
                    return res.status(404).send({ error: 'Withdrawal not found' });
                }

                // Update status
                const updateStatus = await withdrawalsCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: { status: 'approved' } }
                );

                // Decrease user's coin
                const updateUser = await usersCollection.updateOne(
                    { email: withdrawal.worker_email },
                    { $inc: { requested_withdrawal_coins: -withdrawal.withdrawal_coin } }
                );

                await createNotification({
                    message: `Your withdrawal of ${withdrawal.withdrawal_amount}$ via ${withdrawal.payment_system} was approved.`,
                    toEmail: withdrawal.worker_email,
                    actionRoute: "/dashboard/worker-home"
                });

                res.send({
                    success: true,
                    updateStatus,
                    updateUser,
                });
            } catch (error) {
                console.error('Error approving withdrawal:', error);
                res.status(500).send({ message: 'Internal server error' });
            }
        });


        // GET only approved withdrawals
        app.get('/withdrawals/status/approved', verifyFireBaseToken, verifyAdmin, async (req, res) => {
            const result = await withdrawalsCollection.find({ status: 'approved' }).toArray();
            res.send(result);
        });


        // Get all tasks for admin
        app.get('/admin/tasks', verifyFireBaseToken, verifyAdmin, async (req, res) => {
            const result = await tasksCollection.find().toArray();
            res.send(result);
        });

        // Delete task
        app.delete('/tasks/:id', verifyFireBaseToken, async (req, res) => {
            const id = req.params.id;
            const result = await tasksCollection.deleteOne({ _id: new ObjectId(id) });
            res.send(result);
        });

        //Get Buyer Stats (Task count, pending workers, total payments)
        app.get('/buyer/stats/:email', verifyFireBaseToken, async (req, res) => {
            const email = req.params.email;

            const tasks = await tasksCollection.find({ buyer_email: email }).toArray();
            const payments = await paymentsCollection.find({ email }).toArray();

            const totalTaskCount = tasks.length;
            const pendingWorkerCount = tasks.reduce((sum, task) => sum + task.required_workers, 0);
            const totalPayment = payments.reduce((sum, p) => sum + (p.price || 0), 0);

            res.send({
                totalTaskCount,
                pendingWorkerCount,
                totalPayment
            });
        });

        // Get All Submissions for Buyer (where status is pending)
        app.get('/buyer/submissions/:email', verifyFireBaseToken, verifyBuyer, async (req, res) => {
            const email = req.params.email;
            const submissions = await submissionsCollection.find({
                buyer_email: email,
                status: 'pending'
            }).toArray();

            res.send(submissions);
        });

        // Get All Submissions for Buyer (all status)
        app.get('/buyer/submissions-all/:email', verifyFireBaseToken, async (req, res) => {
            const email = req.params.email;

            const submissions = await submissionsCollection.find({
                buyer_email: email
                // status বাদ!
            }).toArray();

            res.send(submissions);
        });


        //Approve Submission
        app.patch('/submissions/approve/:id', verifyFireBaseToken, async (req, res) => {
            const submissionId = req.params.id;
            console.log(submissionId)

            const submission = await submissionsCollection.findOne({ _id: new ObjectId(submissionId) });
            if (!submission) return res.status(404).send({ error: 'Submission not found' });

            const updateSubmission = await submissionsCollection.updateOne(
                { _id: new ObjectId(submissionId) },
                { $set: { status: 'approved' } }
            );

            const updateUserCoin = await usersCollection.updateOne(
                { email: submission.worker_email },
                { $inc: { coins: submission.payable_amount } }
            );

            const updateApprovedWorkers = await tasksCollection.updateOne(
                { _id: new ObjectId(submission.task_id) },
                { $inc: { approved_workers: 1 } }
            );

            //notification
            const notification = {
                message: `You have earned ${submission.payable_amount} coins from ${submission.buyer_name} for completing "${submission.task_title}"`,
                toEmail: submission.worker_email,
                actionRoute: "/dashboard/worker-home",
                time: new Date()
            };
            await notificationCollection.insertOne(notification);


            res.send({ updateSubmission, updateUserCoin, updateApprovedWorkers });
        });


        //increase-coin by accepting
        app.patch('/users/increase-coin/:email', verifyFireBaseToken, async (req, res) => {
            const email = req.params.email;
            const { amount } = req.body;

            const result = await usersCollection.updateOne(
                { email },
                { $inc: { coins: amount } }
            );

            res.send(result);
        });


        //Reject Submission+ increase worker+rejected_workers create or increase
        app.patch('/submission/reject/:id', verifyFireBaseToken, async (req, res) => {
            const submissionId = req.params.id;

            const submission = await submissionsCollection.findOne({ _id: new ObjectId(submissionId) });
            if (!submission) return res.status(404).send({ error: 'Submission not found' });

            const updateSubmission = await submissionsCollection.updateOne(
                { _id: new ObjectId(submissionId) },
                { $set: { status: 'rejected' } }
            );

            const updateTask = await tasksCollection.updateOne(
                { _id: new ObjectId(submission.task_id) },
                {
                    $inc: { required_workers: 1, rejected_workers: 1 }, // ✅ both increase
                    $set: { status: 'pending' },
                    $addToSet: { rejected_tasks: submission.worker_email }
                }
            );

            //notification
            await createNotification({
                message: `Your submission for "${submission.task_title}" was rejected by ${submission.buyer_name}.`,
                toEmail: submission.worker_email,
                actionRoute: "/dashboard/worker-home"
            });

            res.send({ updateSubmission, updateTask });
        });

        //Admin Manage TAsk DELETE Task with refund logic
        app.delete('/all-tasks/:id', async (req, res) => {
            const taskId = req.params.id;
            const task = await tasksCollection.findOne({ _id: new ObjectId(taskId) });

            if (!task) {
                return res.status(404).send({ message: 'Task not found' });
            }

            const { required_workers, payable_amount, buyer_email, status } = task;

            // Only refund if the task is incomplete
            if (status !== 'completed') {
                const refundAmount = required_workers * payable_amount;

                await usersCollection.updateOne(
                    { email: buyer_email },
                    { $inc: { coins: refundAmount } }
                );
            }

            const result = await tasksCollection.deleteOne({ _id: new ObjectId(taskId) });
            res.send(result);
        });

        //patch when admin click the work complete
        app.patch('/tasks/:id/complete', async (req, res) => {
            const { id } = req.params;
            const result = await tasksCollection.updateOne(
                { _id: new ObjectId(id) },
                { $set: { status: 'complete' } }
            );
            res.send(result);
        });


        //Get Notifications
        app.get('/notifications/:email', verifyFireBaseToken, async (req, res) => {
            const email = req.params.email;
            const notifications = await notificationCollection
                .find({ toEmail: email })
                .sort({ time: -1 })
                .toArray();

            res.send(notifications);
        });


        //When Buyer Approves or Rejects Submission
        // app.patch('/submissions/status/:id', verifyFireBaseToken, async (req, res) => {
        //     const id = req.params.id;
        //     const { status } = req.body;

        //     const submission = await submissionsCollection.findOne({ _id: new ObjectId(id) });

        //     const updateResult = await submissionsCollection.updateOne(
        //         { _id: new ObjectId(id) },
        //         { $set: { status } }
        //     );

        //     if (status === 'approved') {
        //         await usersCollection.updateOne(
        //             { email: submission.worker_email },
        //             { $inc: { coins: submission.payable_amount } }
        //         );

        //         await createNotification({
        //             message: `You have earned ${submission.payable_amount} coins from ${submission.buyer_name} for completing "${submission.task_title}"`,
        //             toEmail: submission.worker_email,
        //             actionRoute: "/dashboard/worker-home"
        //         });

        //     } else if (status === 'rejected') {
        //         await tasksCollection.updateOne(
        //             { _id: new ObjectId(submission.task_id) },
        //             {
        //                 $inc: { required_workers: 1 },
        //                 $push: { rejected_tasks: submission.worker_email }
        //             }
        //         );

        //         await createNotification({
        //             message: `Your submission for "${submission.task_title}" was rejected by ${submission.buyer_name}.`,
        //             toEmail: submission.worker_email,
        //             actionRoute: "/dashboard/worker-home"
        //         });
        //     }

        //     res.send(updateResult);
        // });


        //When Admin Approves Withdrawal
        // app.patch('/withdrawals/approve/:id', verifyFireBaseToken, async (req, res) => {
        //     const id = req.params.id;

        //     const withdrawal = await withdrawalsCollection.findOne({ _id: new ObjectId(id) });

        //     const result = await withdrawalsCollection.updateOne(
        //         { _id: new ObjectId(id) },
        //         { $set: { status: 'approved' } }
        //     );

        //     await createNotification({
        //         message: `Your withdrawal of ${withdrawal.withdrawal_amount}$ via ${withdrawal.payment_system} was approved.`,
        //         toEmail: withdrawal.worker_email,
        //         actionRoute: "/dashboard/worker-home"
        //     });

        //     res.send(result);
        // });





        // Send a ping to confirm a successful connection

        // await client.db("admin").command({ ping: 1 });
        // console.log("Pinged your deployment. You successfully connected to MongoDB!");
    } finally {

        // Ensures that the client will close when you finish/error
        // await client.close();
    }
}
run().catch(console.dir);


app.get('/', (req, res) => {
    res.send('CoinLeaf is cooking...');
})

app.listen(port, () => {
    console.log(`CoinLeaf port server is running on port ${port} `);
})